import base64
import json
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, quote
from urllib.request import Request, urlopen

from django.conf import settings
from django.db import transaction as db_tx
from django.utils import timezone

from .models import CustomerNotification, Order


class NotificationDeliveryError(Exception):
    pass


MESSAGES = {
    Order.DeliveryStatus.CREATED: "Votre commande est enregistrée. Nous recherchons un livreur.",
    Order.DeliveryStatus.ASSIGNED: "Un livreur a été attribué à votre commande et se dirige vers l’enlèvement.",
    Order.DeliveryStatus.PICKED_UP: "Votre colis a été récupéré et va être livré.",
    Order.DeliveryStatus.ON_THE_WAY: "Votre colis est en route vers sa destination.",
    Order.DeliveryStatus.DELIVERED: "Votre colis a été livré. Merci pour votre confiance.",
    Order.DeliveryStatus.FAILED: "La livraison rencontre une difficulté. Notre équipe va vous contacter.",
    Order.DeliveryStatus.CANCELLED: "Votre commande a été annulée.",
    CustomerNotification.Type.PICKUP_DELAY: "Le livreur n’a pas encore récupéré votre colis. Nous suivons la situation.",
}


def _phone_to_e164(phone):
    digits = re.sub(r'\D', '', phone)
    if len(digits) == 9:
        return f'+221{digits}'
    if len(digits) == 14 and digits.startswith('00221'):
        return f'+{digits[2:]}'
    if len(digits) == 12 and digits.startswith('221'):
        return f'+{digits}'
    raise NotificationDeliveryError("Le numéro client doit être un numéro sénégalais valide.")


def _message_for(order, event_status, event_type):
    message = f"Commande #{order.pk} : {MESSAGES[event_type]}"
    if event_type == CustomerNotification.Type.CREATED and order.events.filter(
        status=Order.DeliveryStatus.CREATED
    ).exists():
        message = f"Commande #{order.pk} : Nous recherchons un nouveau livreur pour votre livraison."
    if event_type == CustomerNotification.Type.ASSIGNED and order.driver_id:
        driver = order.driver
        name = driver.get_full_name() or 'votre livreur'
        message += f" Livreur : {name}" + (f", tél. {driver.phone}." if driver.phone else ".")
    if settings.PUBLIC_APP_URL:
        base_url = settings.PUBLIC_APP_URL.rstrip('/')
        message += f" Suivi : {base_url}/?suivi={order.pk}"
    return message


def schedule_customer_notification(order, event_status, *, event_type=None):
    event_type = event_type or event_status
    if not settings.CUSTOMER_SMS_ENABLED or event_type not in MESSAGES:
        return
    defaults = {
        'event_status': event_status,
        'message': _message_for(order, event_status, event_type),
    }
    if event_type == CustomerNotification.Type.PICKUP_DELAY:
        notification, created = CustomerNotification.objects.get_or_create(
            order=order,
            event_type=event_type,
            defaults=defaults,
        )
        if not created:
            return
    else:
        notification = CustomerNotification.objects.create(
            order=order,
            event_type=event_type,
            **defaults,
        )
    db_tx.on_commit(
        lambda: deliver_customer_notification(notification.pk),
        robust=True,
    )


def retry_customer_notification(notification):
    if notification.status != CustomerNotification.Status.FAILED:
        raise NotificationDeliveryError("Seuls les SMS en échec peuvent être renvoyés.")
    notification.status = CustomerNotification.Status.PENDING
    notification.error = ''
    notification.save(update_fields=['status', 'error'])
    db_tx.on_commit(
        lambda: deliver_customer_notification(notification.pk),
        robust=True,
    )


def _send_twilio_sms(phone, message):
    account_sid = settings.TWILIO_ACCOUNT_SID
    auth_token = settings.TWILIO_AUTH_TOKEN
    from_number = settings.TWILIO_FROM_NUMBER
    if not account_sid or not auth_token or not from_number:
        raise NotificationDeliveryError(
            "SMS non configurés : renseignez TWILIO_ACCOUNT_SID, "
            "TWILIO_AUTH_TOKEN et TWILIO_FROM_NUMBER."
        )

    url = f'https://api.twilio.com/2010-04-01/Accounts/{quote(account_sid, safe="")}/Messages.json'
    credentials = base64.b64encode(f'{account_sid}:{auth_token}'.encode()).decode()
    request = Request(
        url,
        data=urlencode({
            'To': _phone_to_e164(phone),
            'From': from_number,
            'Body': message,
        }).encode(),
        headers={
            'Authorization': f'Basic {credentials}',
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        method='POST',
    )
    try:
        with urlopen(request, timeout=10) as response:
            result = json.loads(response.read().decode())
    except HTTPError as error:
        raise NotificationDeliveryError(f"Twilio a refusé le SMS (HTTP {error.code}).") from error
    except (URLError, TimeoutError) as error:
        raise NotificationDeliveryError("Twilio est momentanément injoignable.") from error
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise NotificationDeliveryError("Réponse invalide du service SMS Twilio.") from error

    if not isinstance(result, dict) or not result.get('sid'):
        raise NotificationDeliveryError("Twilio n’a pas confirmé la prise en charge du SMS.")
    return result['sid']


def deliver_customer_notification(notification_id):
    notification = CustomerNotification.objects.select_related('order__customer').get(pk=notification_id)
    try:
        provider_reference = _send_twilio_sms(
            notification.order.customer.phone,
            notification.message,
        )
    except NotificationDeliveryError as error:
        notification.status = CustomerNotification.Status.FAILED
        notification.error = str(error)
        notification.attempts += 1
        notification.save(update_fields=['status', 'error', 'attempts'])
        return False

    notification.status = CustomerNotification.Status.SENT
    notification.provider_reference = provider_reference
    notification.error = ''
    notification.attempts += 1
    notification.sent_at = timezone.now()
    notification.save(update_fields=[
        'status', 'provider_reference', 'error', 'attempts', 'sent_at',
    ])
    return True


def notify_overdue_pickup(order):
    from . import dispatch

    if dispatch.pickup_is_overdue(order):
        schedule_customer_notification(
            order,
            Order.DeliveryStatus.ASSIGNED,
            event_type=CustomerNotification.Type.PICKUP_DELAY,
        )


def notify_overdue_pickups():
    from . import dispatch

    threshold = timezone.now() - dispatch.PICKUP_ALERT_AFTER
    orders = Order.objects.filter(
        delivery_status=Order.DeliveryStatus.ASSIGNED,
        driver__isnull=False,
        events__status=Order.DeliveryStatus.ASSIGNED,
        events__created_at__lte=threshold,
    ).select_related('customer').prefetch_related('events').distinct()
    for order in orders:
        notify_overdue_pickup(order)
