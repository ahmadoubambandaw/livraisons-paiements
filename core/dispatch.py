import math
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.utils import timezone

from . import services
from .models import DeliveryOffer, Order, User


OFFER_TIMEOUT = timedelta(seconds=120)
LOCATION_MAX_AGE = timedelta(seconds=75)
PICKUP_ALERT_AFTER = timedelta(minutes=5)
# Un livreur qui a refusé (ou laissé expirer) une course peut se la voir reproposer après ce délai,
# pour qu'une commande ne reste jamais bloquée quand tous les livreurs disponibles l'ont déjà vue.
RETRY_AFTER = timedelta(minutes=5)
ACTIVE_STATUSES = [
    Order.DeliveryStatus.ASSIGNED,
    Order.DeliveryStatus.PICKED_UP,
    Order.DeliveryStatus.ON_THE_WAY,
]


def _distance_km(lat1, lon1, lat2, lon2):
    radius = 6371
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)
    a = math.sin(delta_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2) ** 2
    a = min(1, max(0, a))
    return 2 * radius * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def zone_for_point(latitude, longitude):
    """Zone active dont le cercle contient le point. Si plusieurs se chevauchent, la plus petite gagne."""
    from .models import DeliveryZone
    if latitude is None or longitude is None:
        return None
    zones = DeliveryZone.objects.filter(is_active=True, center_latitude__isnull=False,
                                       center_longitude__isnull=False, radius_km__isnull=False)
    inside = [z for z in zones
              if _distance_km(z.center_latitude, z.center_longitude, latitude, longitude) <= z.radius_km]
    return min(inside, key=lambda z: z.radius_km, default=None)


@transaction.atomic
def process_dispatch():
    now = timezone.now()
    stale_before = now - LOCATION_MAX_AGE
    User.objects.filter(is_available=True).filter(
        Q(location_updated_at__lt=stale_before) | Q(location_updated_at__isnull=True)
    ).update(is_available=False, latitude=None, longitude=None, location_updated_at=None)
    open_offers = DeliveryOffer.objects.select_for_update().filter(status=DeliveryOffer.Status.OFFERED)
    for offer in open_offers.select_related('driver', 'order'):
        if (offer.expires_at <= now or not offer.driver.is_available
                or not offer.driver.location_updated_at
                or offer.driver.location_updated_at < stale_before
                or offer.order.driver_id):
            offer.status = DeliveryOffer.Status.EXPIRED
            offer.responded_at = now
            offer.save(update_fields=['status', 'responded_at'])
            services.audit(None, 'delivery.offer.expired', offer, order=offer.order_id)

    orders = Order.objects.select_for_update().filter(
        driver__isnull=True,
        delivery_status=Order.DeliveryStatus.CREATED,
        pickup_latitude__isnull=False,
        pickup_longitude__isnull=False,
    ).order_by('created_at')[:100]
    for order in orders:
        if DeliveryOffer.objects.filter(
            order=order, status=DeliveryOffer.Status.OFFERED
        ).exists():
            continue
        tried = DeliveryOffer.objects.filter(
            order=order,
            status__in=[DeliveryOffer.Status.REJECTED, DeliveryOffer.Status.EXPIRED],
            responded_at__gte=now - RETRY_AFTER,
        ).values_list('driver_id', flat=True)
        candidates = User.objects.filter(
            role=User.Role.DRIVER,
            is_active=True,
            is_available=True,
            latitude__isnull=False,
            longitude__isnull=False,
            location_updated_at__gte=stale_before,
        ).annotate(
            active_missions=Count('missions', filter=Q(missions__delivery_status__in=ACTIVE_STATUSES))
        ).filter(active_missions=0).exclude(pk__in=tried).exclude(
            delivery_offers__status=DeliveryOffer.Status.OFFERED
        ).distinct()
        ranked = sorted(
            candidates,
            key=lambda driver: (
                _distance_km(order.pickup_latitude, order.pickup_longitude,
                            driver.latitude, driver.longitude),
                driver.active_missions,
                driver.pk,
            ),
        )
        if not ranked:
            continue
        driver = ranked[0]
        try:
            with transaction.atomic():
                offer = DeliveryOffer.objects.create(
                    order=order,
                    driver=driver,
                    expires_at=now + OFFER_TIMEOUT,
                )
        except IntegrityError:
            continue
        services.audit(
            None, 'delivery.offer.created', offer,
            order=order.pk, driver=driver.pk, expires_at=offer.expires_at.isoformat(),
        )
        from .push import notify_offer
        notify_offer(offer)


def driver_is_live(driver, now=None):
    """Disponible, avec une position GPS récente (même règle que pour les propositions)."""
    now = now or timezone.now()
    return bool(driver.is_available and driver.location_updated_at
                and driver.location_updated_at >= now - LOCATION_MAX_AGE
                and driver.latitude is not None and driver.longitude is not None)


def open_orders():
    """Commandes en attente d'un livreur, que les livreurs disponibles peuvent prendre eux-mêmes."""
    return Order.objects.filter(
        driver__isnull=True,
        delivery_status=Order.DeliveryStatus.CREATED,
        pickup_latitude__isnull=False,
        pickup_longitude__isnull=False,
    )


def distance_to(driver, order):
    return _distance_km(order.pickup_latitude, order.pickup_longitude, driver.latitude, driver.longitude)


def pickup_assigned_at(order):
    events = list(order.events.all())
    return next(
        (event.created_at for event in reversed(events)
         if event.status == Order.DeliveryStatus.ASSIGNED),
        None,
    )


def pickup_wait_minutes(order, now=None):
    assigned_at = pickup_assigned_at(order)
    if not assigned_at:
        return None
    now = now or timezone.now()
    return max(0, int((now - assigned_at).total_seconds() // 60))


def pickup_is_overdue(order, now=None):
    if order.delivery_status != Order.DeliveryStatus.ASSIGNED:
        return False
    assigned_at = pickup_assigned_at(order)
    return bool(assigned_at and assigned_at <= (now or timezone.now()) - PICKUP_ALERT_AFTER)


class TakeError(Exception):
    pass


@transaction.atomic
def take_order(driver, order_id):
    """Le livreur prend directement une commande libre. Premier arrivé, premier servi."""
    now = timezone.now()
    driver = User.objects.select_for_update().get(pk=driver.pk)
    if not driver_is_live(driver, now):
        raise TakeError('Activez « Me rendre disponible » (GPS actif) pour prendre une course.')
    if driver.missions.filter(delivery_status__in=ACTIVE_STATUSES).exists():
        raise TakeError('Terminez votre mission en cours avant d’en prendre une autre.')
    order = open_orders().select_for_update().filter(pk=order_id).first()
    if not order:
        raise TakeError('Cette course n’est plus disponible : un autre livreur l’a déjà prise.')
    # Les propositions en cours pour cette commande, ou adressées à ce livreur, sont closes.
    for offer in DeliveryOffer.objects.select_for_update().filter(
        Q(order=order) | Q(driver=driver), status=DeliveryOffer.Status.OFFERED,
    ):
        offer.status = (DeliveryOffer.Status.ACCEPTED
                        if offer.order_id == order.pk and offer.driver_id == driver.pk
                        else DeliveryOffer.Status.EXPIRED)
        offer.responded_at = now
        offer.save(update_fields=['status', 'responded_at'])
    order.driver = driver
    order.save(update_fields=['driver', 'updated_at'])
    services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, driver)
    services.audit(driver, 'delivery.order.taken', order, driver=driver.pk)
    return order
