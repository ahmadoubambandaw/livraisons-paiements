"""Règles métier : enregistrement idempotent des transactions et rapprochement.

Principe : on ne confirme jamais un paiement sur une capture d'écran, et on n'associe
jamais une transaction "au hasard" quand plusieurs commandes peuvent correspondre.
"""
from django.db import transaction as db_tx
from django.utils import timezone

from .notifications import schedule_customer_notification
from .models import AuditLog, DeliveryEvent, DeliveryOffer, Order, PaymentMatch, Transaction

T, O = Transaction.Status, Order.PaymentStatus


class MatchError(Exception):
    pass


class OrderActionError(Exception):
    pass


def audit(user, action, obj, **details):
    AuditLog.objects.create(user=user, action=action, object_type=obj.__class__.__name__,
                            object_id=str(obj.pk), details=details)


def create_priced_order(*, customer, delivery_zone, items_description="", **order_fields):
    # Le client paie par QR uniquement le tarif de la zone : le prix du colis n'est ni saisi ni encaissé ici.
    delivery_fee = delivery_zone.fee
    order = Order.objects.create(
        customer=customer,
        items_description=items_description,
        delivery_zone=delivery_zone,
        delivery_fee=delivery_fee,
        amount=delivery_fee,
        **order_fields,
    )
    schedule_customer_notification(order, Order.DeliveryStatus.CREATED)
    return order


@db_tx.atomic
def record_transaction(*, account, reference, amount, received_at, fees=0, payer_phone='',
                       provider_status='success', raw=None, user=None):
    """Enregistre une transaction de façon idempotente. Retourne (transaction, created)."""
    tx, created = Transaction.objects.get_or_create(
        merchant_account=account, provider_reference=reference,
        defaults=dict(amount=amount, fees=fees, received_at=received_at,
                      payer_phone=payer_phone, raw_payload=raw or {}))
    if not created:
        return tx, False  # doublon : jamais compté deux fois
    if provider_status == 'failed':
        tx.status = T.FAILED
        tx.save(update_fields=['status'])
    elif provider_status == 'pending':
        tx.status = T.PENDING
        tx.save(update_fields=['status'])
    else:
        reconcile(tx)
    audit(user, 'transaction.recorded', tx, status=tx.status, reference=reference)
    return tx, True


@db_tx.atomic
def reconcile(tx):
    """Rapprochement automatique : seulement si UNE commande correspond sans ambiguïté."""
    candidates = list(Order.objects.select_for_update()
                      .filter(payment_status=O.PENDING, amount=tx.amount))
    if len(candidates) == 1:
        _link(tx, candidates[0], mode=PaymentMatch.Mode.AUTO, user=None, reason='')
    elif len(candidates) > 1:
        tx.status = T.TO_CHECK
        tx.save(update_fields=['status'])
        Order.objects.filter(pk__in=[c.pk for c in candidates]).update(payment_status=O.TO_CHECK)
    else:
        tx.status = T.UNIDENTIFIED
        tx.save(update_fields=['status'])
    return tx


@db_tx.atomic
def manual_match(tx, order, user, reason):
    """Rapprochement manuel de secours (administrateur, motif obligatoire, journalisé)."""
    if not reason.strip():
        raise MatchError('Un motif est obligatoire pour un rapprochement manuel.')
    tx = Transaction.objects.select_for_update().get(pk=tx.pk)
    order = Order.objects.select_for_update().get(pk=order.pk)
    if tx.status not in (T.TO_CHECK, T.UNIDENTIFIED, T.PENDING):
        raise MatchError('Cette transaction est déjà traitée.')
    if order.payment_status == O.CONFIRMED:
        raise MatchError('Cette commande est déjà payée.')
    if tx.amount != order.amount:
        raise MatchError('Montant différent : paiements partiels/excédentaires à traiter à part.')
    _link(tx, order, mode=PaymentMatch.Mode.MANUAL, user=user, reason=reason)
    # Les autres commandes laissées « à vérifier » repassent en attente si plus aucune ambiguïté.
    others = Order.objects.filter(payment_status=O.TO_CHECK, amount=tx.amount).exclude(pk=order.pk)
    if not Transaction.objects.filter(status=T.TO_CHECK, amount=tx.amount).exists():
        others.update(payment_status=O.PENDING)


def _link(tx, order, *, mode, user, reason):
    PaymentMatch.objects.create(transaction=tx, order=order, mode=mode,
                                validated_by=user, reason=reason)
    tx.status = T.MATCHED
    tx.save(update_fields=['status'])
    order.payment_status = O.CONFIRMED
    order.save(update_fields=['payment_status', 'updated_at'])
    audit(user, f'payment.matched.{mode}', tx, order=order.pk, reason=reason)


def add_delivery_event(order, status, user, note='', proof=None):
    if status == Order.DeliveryStatus.DELIVERED and not proof:
        raise OrderActionError("Une photo de remise à l’adresse de livraison est obligatoire.")
    order.delivery_status = status
    order.save(update_fields=['delivery_status', 'updated_at'])
    event = DeliveryEvent.objects.create(order=order, status=status, note=note,
                                         author=user, proof=proof or '')
    audit(user, 'delivery.status', order, status=status)
    if status == Order.DeliveryStatus.DELIVERED:
        from .earnings import record_earning
        record_earning(order)
    schedule_customer_notification(order, status)
    return event


@db_tx.atomic
def release_order(order, user, reason, *, source):
    order = Order.objects.select_for_update().get(pk=order.pk)
    if order.delivery_status != Order.DeliveryStatus.ASSIGNED or not order.driver_id:
        raise OrderActionError("Seule une commande attribuée et pas encore récupérée peut être libérée.")
    previous_driver_id = order.driver_id
    now = timezone.now()
    DeliveryOffer.objects.filter(
        order=order,
        driver_id=previous_driver_id,
        status=DeliveryOffer.Status.ACCEPTED,
    ).update(status=DeliveryOffer.Status.REJECTED, responded_at=now)
    order.driver = None
    order.save(update_fields=['driver', 'updated_at'])
    add_delivery_event(order, Order.DeliveryStatus.CREATED, user, note=reason)
    audit(user, f'delivery.order.released.{source}', order,
          driver=previous_driver_id, reason=reason)
    return order


@db_tx.atomic
def cancel_order(order, user, reason):
    order = Order.objects.select_for_update().get(pk=order.pk)
    if order.delivery_status not in (
        Order.DeliveryStatus.CREATED,
        Order.DeliveryStatus.ASSIGNED,
    ):
        raise OrderActionError("La commande ne peut plus être annulée après la récupération du colis.")
    now = timezone.now()
    order.offers.filter(status=DeliveryOffer.Status.OFFERED).update(
        status=DeliveryOffer.Status.EXPIRED,
        responded_at=now,
    )
    order.driver = None
    order.save(update_fields=['driver', 'updated_at'])
    add_delivery_event(order, Order.DeliveryStatus.CANCELLED, user, note=reason)
    audit(user, 'order.cancelled.public', order, reason=reason)
    return order
