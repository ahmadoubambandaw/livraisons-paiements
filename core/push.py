"""Alertes sur téléphone (Web Push) : nouvelle course pour un livreur, nouvelle commande pour l'admin.

Les clés VAPID viennent des variables VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY si elles existent,
sinon elles sont créées une fois et gardées en base (jamais envoyées au navigateur, sauf la publique).
"""
import base64
import hashlib
import json
import logging

from django.conf import settings
from django.db import IntegrityError, transaction as db_tx
from django.utils import timezone

from .models import PushSubscription, User, WebPushKeys

logger = logging.getLogger(__name__)


def _b64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode()


def _keys():
    if settings.VAPID_PUBLIC_KEY and settings.VAPID_PRIVATE_KEY:
        return settings.VAPID_PUBLIC_KEY, settings.VAPID_PRIVATE_KEY
    row = WebPushKeys.objects.filter(pk=1).first()
    if not row:
        from cryptography.hazmat.primitives import serialization
        from py_vapid import Vapid01
        vapid = Vapid01()
        vapid.generate_keys()
        public = _b64url(vapid.public_key.public_bytes(serialization.Encoding.X962,
                                                       serialization.PublicFormat.UncompressedPoint))
        try:
            row = WebPushKeys.objects.create(pk=1, public_key=public, private_pem=vapid.private_pem().decode())
        except IntegrityError:  # créé au même moment par une autre requête
            row = WebPushKeys.objects.get(pk=1)
    return row.public_key, row.private_pem


def public_key():
    return _keys()[0]


def subscribe(user, data, user_agent=''):
    endpoint = str(data.get('endpoint') or '')
    keys = data.get('keys') or {}
    if not endpoint.startswith('https://') or not keys.get('p256dh') or not keys.get('auth'):
        raise ValueError('Abonnement invalide.')
    digest = hashlib.sha256(endpoint.encode()).hexdigest()
    sub, _ = PushSubscription.objects.update_or_create(
        endpoint_hash=digest,
        defaults={'user': user, 'endpoint': endpoint, 'p256dh': str(keys['p256dh'])[:200],
                  'auth': str(keys['auth'])[:100], 'user_agent': user_agent[:300]})
    return sub


def unsubscribe(user, endpoint):
    digest = hashlib.sha256(str(endpoint or '').encode()).hexdigest()
    return PushSubscription.objects.filter(user=user, endpoint_hash=digest).delete()[0]


def _send(sub_ids, payload):
    from py_vapid import Vapid01
    from pywebpush import WebPushException, webpush

    _, pem = _keys()
    vapid = Vapid01.from_pem(pem.encode())
    sent = 0
    for sub in PushSubscription.objects.filter(pk__in=sub_ids):
        try:
            webpush({'endpoint': sub.endpoint, 'keys': {'p256dh': sub.p256dh, 'auth': sub.auth}},
                    data=json.dumps(payload), vapid_private_key=vapid,
                    vapid_claims={'sub': settings.VAPID_CONTACT}, ttl=300, timeout=5,
                    headers={'Urgency': 'high'})
            sub.last_sent_at = timezone.now()
            sub.save(update_fields=['last_sent_at'])
            sent += 1
        except WebPushException as exc:
            code = getattr(exc.response, 'status_code', None)
            if code in (404, 410):  # téléphone désabonné ou application désinstallée
                sub.delete()
            else:
                logger.warning('Alerte non envoyée (%s) : %s', code, str(exc)[:200])
        except Exception as exc:  # une alerte ratée ne doit jamais bloquer une course
            logger.warning('Alerte non envoyée : %s', str(exc)[:200])
    return sent


def notify_users(users, *, title, body, url='/', tag='', urgent=False):
    """Envoie après la validation de la transaction en cours ; ne lève jamais d'erreur."""
    ids = list(PushSubscription.objects.filter(user__in=users, user__is_active=True).values_list('pk', flat=True))
    if not ids:
        return
    payload = {'title': title, 'body': body, 'url': url, 'tag': tag, 'urgent': urgent}
    db_tx.on_commit(lambda: _send(ids, payload))


def notify_offer(offer):
    order = offer.order
    where = order.pickup_address or 'point de collecte'
    notify_users([offer.driver], title='🛵 Nouvelle course !',
                 body=f'#{order.pk} · {order.delivery_zone.name if order.delivery_zone else "Dakar"} · '
                      f'{int(order.amount):,} F · Enlèvement : {where}'.replace(',', ' '),
                 url='/', tag=f'offer-{offer.pk}', urgent=True)


def notify_admins_new_order(order):
    admins = User.objects.filter(role=User.Role.ADMIN, is_active=True)
    notify_users(admins, title=f'Nouvelle commande #{order.pk}',
                 body=f'{order.customer.name} · {order.delivery_zone.name if order.delivery_zone else ""} · '
                      f'{int(order.amount):,} F'.replace(',', ' '),
                 url=f'/#orders?open={order.pk}', tag=f'order-{order.pk}')
