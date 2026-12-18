"""Paiement Wave / Orange Money via PayTech (paytech.sn).

Sécurité :
- les clés restent sur le serveur (variables d'environnement PAYTECH_API_KEY / PAYTECH_API_SECRET) ;
- une commande n'est marquée payée que sur une notification (IPN) signée par PayTech,
  jamais sur le simple retour du client vers la page « succès » ;
- le montant signé doit être celui demandé, et la référence doit être connue.
"""
import hashlib
import hmac
import json
import logging
import secrets
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.db import transaction as db_tx
from django.utils import timezone

from .models import MerchantAccount, OnlinePayment, Order, Transaction

logger = logging.getLogger(__name__)

API_BASE = 'https://paytech.sn/api'
TIMEOUT = 15
TARGETS = {
    MerchantAccount.Provider.WAVE: 'Wave',
    MerchantAccount.Provider.ORANGE_MONEY: 'Orange Money',
}
NEGATIVE_WORDS = ('cancel', 'fail', 'refus', 'expir', 'reject')


class PayTechError(Exception):
    pass


def is_configured():
    return bool(settings.PAYTECH_API_KEY and settings.PAYTECH_API_SECRET)


def _headers():
    return {
        'API_KEY': settings.PAYTECH_API_KEY,
        'API_SECRET': settings.PAYTECH_API_SECRET,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'NioFarLogistic/1.0',
    }


def _call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API_BASE + path, data=data, headers=_headers(), method=method)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            return json.loads(resp.read().decode() or '{}')
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors='replace')[:300]
        logger.warning('PayTech %s %s → HTTP %s : %s', method, path, exc.code, detail)
        raise PayTechError(f'PayTech a répondu {exc.code}.') from exc
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        logger.warning('PayTech %s %s injoignable : %s', method, path, exc)
        raise PayTechError('PayTech est injoignable pour le moment.') from exc


def start_checkout(order, method, *, ipn_url, success_url, cancel_url, requested_by='customer'):
    """Crée une session de paiement PayTech et retourne l'OnlinePayment (avec checkout_url)."""
    if not is_configured():
        raise PayTechError("Le paiement en ligne n'est pas encore activé.")
    if method not in TARGETS:
        raise PayTechError('Moyen de paiement inconnu.')
    if order.payment_status == Order.PaymentStatus.CONFIRMED:
        raise PayTechError('Cette commande est déjà payée.')
    if order.delivery_status == Order.DeliveryStatus.CANCELLED:
        raise PayTechError('Cette commande est annulée.')

    reference = f'NF{order.pk}-{secrets.token_hex(4).upper()}'
    payment = OnlinePayment.objects.create(order=order, reference=reference, method=method,
                                           amount=order.amount, requested_by=requested_by)
    body = {
        'item_name': f'Livraison Nio Far #{order.pk}',
        'item_price': int(order.amount),
        'currency': 'XOF',
        'ref_command': reference,
        'command_name': f'Livraison #{order.pk} — {order.delivery_zone.name if order.delivery_zone else "Dakar"}',
        'env': settings.PAYTECH_ENV,
        'ipn_url': ipn_url,
        'success_url': success_url,
        'cancel_url': cancel_url,
        'target_payment': TARGETS[method],
        'custom_field': json.dumps({'order_id': order.pk, 'reference': reference}),
    }
    result = _call('POST', '/payment/request-payment', body)
    url = result.get('redirect_url') or result.get('redirectUrl') or ''
    if str(result.get('success')) != '1' or not url.startswith('https://'):
        logger.warning('PayTech a refusé la demande %s : %s', reference, str(result)[:300])
        payment.status = OnlinePayment.Status.CANCELLED
        payment.save(update_fields=['status'])
        raise PayTechError(result.get('message') or 'PayTech a refusé la demande de paiement.')
    payment.token = str(result.get('token') or '')[:120]
    payment.checkout_url = url[:500]
    payment.save(update_fields=['token', 'checkout_url'])
    return payment


def _amount(value):
    try:
        return Decimal(str(value).strip()).quantize(Decimal('1'))
    except (InvalidOperation, ValueError):
        return None


def _same(expected, received):
    return bool(received) and hmac.compare_digest(expected.lower(), str(received).strip().lower())


def is_authentic(data):
    """Vérifie que la notification vient bien de PayTech (HMAC recommandé, sinon empreintes SHA256)."""
    key, secret = settings.PAYTECH_API_KEY, settings.PAYTECH_API_SECRET
    if not key or not secret:
        return False
    ref = str(data.get('ref_command') or '')
    signature = data.get('hmac_compute')
    if signature:
        for field in ('item_price', 'final_item_price'):
            amount = _amount(data.get(field))
            if amount is None:
                continue
            message = f'{amount}|{ref}|{key}'
            if _same(hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest(), signature):
                return True
        return False
    return (_same(hashlib.sha256(key.encode()).hexdigest(), data.get('api_key_sha256'))
            and _same(hashlib.sha256(secret.encode()).hexdigest(), data.get('api_secret_sha256')))


def _status_says_not_paid(token):
    """Second avis auprès de PayTech. Retourne True seulement si PayTech dit clairement « non payé »."""
    if not token:
        return False
    try:
        result = _call('GET', '/payment/get-status?' + urllib.parse.urlencode({'token_payment': token}))
    except PayTechError:
        return False  # PayTech injoignable : la notification signée fait foi
    if str(result.get('success')) not in ('1', 'True', 'true'):
        return False
    found = []
    for holder in (result, result.get('data') or {}, result.get('payment') or {}):
        if isinstance(holder, dict):
            found += [str(holder.get(k) or '').lower() for k in ('type_event', 'status', 'payment_status', 'state')]
    return any(word in value for value in found for word in NEGATIVE_WORDS)


def _provider_account(method):
    account = MerchantAccount.objects.filter(provider=method, merchant_reference='PAYTECH').first()
    if account:
        return account
    return MerchantAccount.objects.create(provider=method, label='PayTech (paiement en ligne)',
                                          merchant_reference='PAYTECH', is_active=False)


def _method_from(paid_with, default):
    text = (paid_with or '').lower()
    if 'wave' in text:
        return MerchantAccount.Provider.WAVE
    if 'orange' in text or text.startswith('om'):
        return MerchantAccount.Provider.ORANGE_MONEY
    return default


def handle_notification(data):
    """Traite une IPN. Retourne un court texte d'état (pour les journaux et la réponse HTTP)."""
    from .services import _link, audit  # import tardif : services importe les modèles

    if not is_authentic(data):
        logger.warning('IPN PayTech refusée : signature invalide (réf. %s)', data.get('ref_command'))
        return 'signature invalide'
    reference = str(data.get('ref_command') or '')
    event = str(data.get('type_event') or '')
    safe = {k: v for k, v in data.items() if k not in ('api_key_sha256', 'api_secret_sha256', 'hmac_compute')}

    with db_tx.atomic():
        payment = OnlinePayment.objects.select_for_update().select_related('order').filter(reference=reference).first()
        if not payment:
            return 'référence inconnue'
        if payment.status == OnlinePayment.Status.PAID:
            return 'déjà traité'
        payment.raw_notification = safe
        if event != 'sale_complete':
            payment.status = OnlinePayment.Status.CANCELLED
            payment.save(update_fields=['status', 'raw_notification'])
            audit(None, 'payment.online.cancelled', payment.order, reference=reference, event=event)
            return 'annulé'
        if _amount(data.get('item_price')) != payment.amount:
            payment.save(update_fields=['raw_notification'])
            audit(None, 'payment.online.amount_mismatch', payment.order, reference=reference,
                  received=str(data.get('item_price')), expected=str(payment.amount))
            return 'montant différent'

    if _status_says_not_paid(payment.token):
        audit(None, 'payment.online.status_refused', payment.order, reference=reference)
        return 'refusé par PayTech'

    with db_tx.atomic():
        payment = OnlinePayment.objects.select_for_update().get(pk=payment.pk)
        if payment.status == OnlinePayment.Status.PAID:
            return 'déjà traité'
        order = Order.objects.select_for_update().get(pk=payment.order_id)
        payment.status = OnlinePayment.Status.PAID
        payment.paid_at = timezone.now()
        payment.paid_with = str(data.get('payment_method') or '')[:60]
        payment.payer_phone = str(data.get('client_phone') or '')[:30]
        payment.raw_notification = safe
        payment.save()
        method = _method_from(payment.paid_with, payment.method)
        tx, _ = Transaction.objects.get_or_create(
            merchant_account=_provider_account(method), provider_reference=reference,
            defaults=dict(amount=payment.amount, received_at=payment.paid_at,
                          payer_phone=payment.payer_phone, raw_payload=safe))
        if order.payment_status == Order.PaymentStatus.CONFIRMED or hasattr(tx, 'match'):
            # Déjà payée autrement (ex. QR) : on garde la trace pour un remboursement éventuel.
            tx.status = Transaction.Status.TO_CHECK
            tx.save(update_fields=['status'])
            audit(None, 'payment.online.duplicate', order, reference=reference)
            return 'payé deux fois — à vérifier'
        _link(tx, order, mode='auto', user=None, reason=f'PayTech {payment.paid_with or ""}'.strip())
        audit(None, 'payment.online.paid', order, reference=reference, method=payment.paid_with)
    return 'payé'
