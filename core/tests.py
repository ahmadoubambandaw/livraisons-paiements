from datetime import timedelta
from io import BytesIO
from urllib.parse import parse_qs
from django.utils import timezone
from django.test import TransactionTestCase, override_settings
from rest_framework.test import APITestCase
from unittest.mock import patch

from . import dispatch
from .dispatch import process_dispatch
from . import services
from .notifications import notify_overdue_pickup
from .models import (AuditLog, Customer, CustomerFeedback, CustomerNotification, DeliveryEvent,
                     DeliveryOffer, DeliveryZone, MerchantAccount, Order, PickupLocation,
                     Transaction, User)


@override_settings(CUSTOMER_SMS_ENABLED=True)  # la plupart des tests vérifient aussi les SMS
class BaseCase(APITestCase):
    keep_seed_zones = False  # zones de Dakar créées par la migration 0012

    def setUp(self):
        if not self.keep_seed_zones:
            DeliveryZone.objects.all().delete()
        self.admin = User.objects.create_user('admin', password='x', role='admin')
        self.d1 = User.objects.create_user('d1', password='x', role='driver')
        self.d2 = User.objects.create_user('d2', password='x', role='driver')
        self.cust = Customer.objects.create(name='Awa', phone='770000000', address='Dakar')
        self.wave = MerchantAccount.objects.create(provider='wave', label='Wave principal')
        self.zone = DeliveryZone.objects.create(name='Dakar', fee=2000)

    def order(self, amount, driver=None):
        return Order.objects.create(customer=self.cust, items_description='colis',
                                    amount=amount, driver=driver, created_by=self.admin)

    def payload(self, ref, amount, **kw):
        return {'merchant_account': self.wave.pk, 'provider_reference': ref, 'amount': amount,
                'received_at': timezone.now().isoformat(), **kw}


class CustomerNotificationTests(BaseCase):
    @override_settings(
        TWILIO_ACCOUNT_SID='AC-test',
        TWILIO_AUTH_TOKEN='test-token',
        TWILIO_FROM_NUMBER='+15005550006',
        PUBLIC_APP_URL='https://livraison.example',
    )
    @patch('core.notifications.db_tx.on_commit',
           side_effect=lambda callback, robust=False: callback())
    @patch('core.notifications.urlopen')
    def test_delivery_event_sends_sms_to_customer_and_records_provider_reference(
        self, urlopen, _on_commit,
    ):
        urlopen.return_value = BytesIO(b'{"sid":"SM-test"}')
        order = self.order(2000)

        services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, self.admin)

        notification = CustomerNotification.objects.get(order=order)
        request = urlopen.call_args.args[0]
        payload = parse_qs(request.data.decode())
        self.assertEqual(notification.status, CustomerNotification.Status.SENT)
        self.assertEqual(notification.provider_reference, 'SM-test')
        self.assertEqual(notification.attempts, 1)
        self.assertEqual(payload['To'], ['+221770000000'])
        self.assertIn(f'?suivi={order.pk}', payload['Body'][0])

    @override_settings(TWILIO_ACCOUNT_SID='', TWILIO_AUTH_TOKEN='', TWILIO_FROM_NUMBER='')
    @patch('core.notifications.db_tx.on_commit',
           side_effect=lambda callback, robust=False: callback())
    def test_assigned_sms_includes_driver_name_and_phone(self, _on_commit):
        self.d1.first_name, self.d1.last_name, self.d1.phone = 'Moussa', 'Diop', '771112233'
        self.d1.save()
        order = self.order(2000, self.d1)
        services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, self.d1)
        message = CustomerNotification.objects.get(order=order).message
        self.assertIn('Livreur : Moussa Diop, tél. 771112233.', message)

        other = self.order(2000)  # sans livreur : pas de mention
        services.add_delivery_event(other, Order.DeliveryStatus.PICKED_UP, self.admin)
        self.assertNotIn('Livreur :', CustomerNotification.objects.get(order=other).message)

    @override_settings(TWILIO_ACCOUNT_SID='', TWILIO_AUTH_TOKEN='', TWILIO_FROM_NUMBER='')
    @patch('core.notifications.db_tx.on_commit',
           side_effect=lambda callback, robust=False: callback())
    def test_missing_twilio_configuration_is_visible_as_failed_notification(self, _on_commit):
        order = self.order(2000)

        services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, self.admin)

        notification = CustomerNotification.objects.get(order=order)
        self.assertEqual(notification.status, CustomerNotification.Status.FAILED)
        self.assertIn('SMS non configurés', notification.error)
        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.get('/api/dashboard/').data['notifications_failed'], 1)

    @override_settings(TWILIO_ACCOUNT_SID='', TWILIO_AUTH_TOKEN='', TWILIO_FROM_NUMBER='')
    @patch('core.notifications.db_tx.on_commit',
           side_effect=lambda callback, robust=False: callback())
    def test_overdue_pickup_sms_is_created_once_after_five_minutes(self, _on_commit):
        order = self.order(2000, self.d1)
        order.delivery_status = Order.DeliveryStatus.ASSIGNED
        order.save(update_fields=['delivery_status'])
        event = DeliveryEvent.objects.create(
            order=order,
            status=Order.DeliveryStatus.ASSIGNED,
            author=self.d1,
        )
        DeliveryEvent.objects.filter(pk=event.pk).update(
            created_at=timezone.now() - timedelta(minutes=6)
        )

        notify_overdue_pickup(order)
        notify_overdue_pickup(order)

        notifications = CustomerNotification.objects.filter(
            order=order,
            event_type=CustomerNotification.Type.PICKUP_DELAY,
        )
        self.assertEqual(notifications.count(), 1)
        self.assertEqual(notifications.get().status, CustomerNotification.Status.FAILED)


class ReconciliationTests(BaseCase):
    def test_unique_amount_is_matched_automatically(self):
        o = self.order(5000)
        self.client.force_authenticate(self.admin)
        r = self.client.post('/api/transactions/import/', self.payload('T1', 5000), format='json')
        self.assertEqual(r.status_code, 201)
        o.refresh_from_db()
        self.assertEqual(o.payment_status, 'confirmed')

    def test_ambiguous_amount_stays_to_check(self):
        a, b = self.order(5000), self.order(5000)
        self.client.force_authenticate(self.admin)
        r = self.client.post('/api/transactions/import/', self.payload('T1', 5000), format='json')
        self.assertEqual(r.data['status'], 'to_check')
        for o in (a, b):
            o.refresh_from_db()
            self.assertEqual(o.payment_status, 'to_check')

    def test_manual_match_resolves_ambiguity_and_is_audited(self):
        a, b = self.order(5000), self.order(5000)
        self.client.force_authenticate(self.admin)
        tx_id = self.client.post('/api/transactions/import/', self.payload('T1', 5000), format='json').data['id']
        bad = self.client.post(f'/api/transactions/{tx_id}/match/', {'order': a.pk, 'reason': ' '}, format='json')
        self.assertEqual(bad.status_code, 400)
        ok = self.client.post(f'/api/transactions/{tx_id}/match/',
                              {'order': a.pk, 'reason': 'Client confirmé par téléphone'}, format='json')
        self.assertEqual(ok.status_code, 200)
        a.refresh_from_db(); b.refresh_from_db()
        self.assertEqual(a.payment_status, 'confirmed')
        self.assertEqual(b.payment_status, 'pending')
        self.assertTrue(AuditLog.objects.filter(action='payment.matched.manual').exists())

    def test_duplicate_reference_is_not_counted_twice(self):
        self.order(5000)
        self.client.force_authenticate(self.admin)
        self.client.post('/api/transactions/import/', self.payload('T1', 5000), format='json')
        r = self.client.post('/api/transactions/import/', self.payload('T1', 5000), format='json')
        self.assertTrue(r.data['duplicate'])
        self.assertEqual(Transaction.objects.count(), 1)
        self.assertEqual(self.client.get('/api/dashboard/').data['confirmed_total'], 5000)

    def test_unknown_amount_is_unidentified(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post('/api/transactions/import/', self.payload('T9', 1234), format='json')
        self.assertEqual(r.data['status'], 'unidentified')

    def test_failed_payment_never_confirms(self):
        o = self.order(5000)
        self.client.force_authenticate(self.admin)
        self.client.post('/api/transactions/import/',
                         self.payload('T1', 5000, provider_status='failed'), format='json')
        o.refresh_from_db()
        self.assertEqual(o.payment_status, 'pending')


class PermissionTests(BaseCase):
    def test_driver_sees_only_own_missions_with_limited_fields(self):
        mine, other = self.order(3000, self.d1), self.order(4000, self.d2)
        self.client.force_authenticate(self.d1)
        r = self.client.get('/api/orders/')
        self.assertEqual([o['id'] for o in r.data], [mine.pk])
        self.assertNotIn('created_by', r.data[0])
        self.assertEqual(self.client.get(f'/api/orders/{other.pk}/').status_code, 404)

    def test_driver_cannot_touch_finances_or_orders(self):
        o = self.order(3000, self.d1)
        self.client.force_authenticate(self.d1)
        self.assertEqual(self.client.get('/api/transactions/').status_code, 403)
        self.assertEqual(self.client.get('/api/dashboard/').status_code, 403)
        self.assertEqual(self.client.get('/api/pickup-location/').status_code, 403)
        self.assertEqual(self.client.put('/api/pickup-location/', {}, format='json').status_code, 403)
        self.assertEqual(self.client.post('/api/transactions/import/', self.payload('X', 3000),
                                          format='json').status_code, 403)
        self.assertEqual(self.client.post('/api/orders/', {}, format='json').status_code, 403)
        self.assertEqual(self.client.patch(f'/api/orders/{o.pk}/', {'amount': 1}, format='json').status_code, 403)

    def test_driver_updates_delivery_and_reports_claim_only(self):
        o = self.order(3000, self.d1)
        self.client.force_authenticate(self.d1)
        missing_proof = self.client.post(
            f'/api/orders/{o.pk}/delivery-status/',
            {'status': 'delivered'},
            format='json',
        )
        self.assertEqual(missing_proof.status_code, 400)
        r = self.client.post(f'/api/orders/{o.pk}/delivery-status/', {
            'status': 'delivered',
            'note': 'Remis au destinataire devant la boutique.',
            'proof': _image('delivery-proof.png'),
        }, format='multipart')
        self.assertEqual(r.status_code, 200)
        event = DeliveryEvent.objects.get(order=o, status=Order.DeliveryStatus.DELIVERED)
        self.assertTrue(event.proof)
        self.assertEqual(event.note, 'Remis au destinataire devant la boutique.')
        self.client.post(f'/api/orders/{o.pk}/payment-claim/', {'note': 'dit avoir payé'}, format='json')
        o.refresh_from_db()
        self.assertEqual(o.delivery_status, 'delivered')
        self.assertEqual(o.payment_status, 'pending')  # inchangé

    def test_driver_cannot_update_other_drivers_mission(self):
        o = self.order(3000, self.d2)
        self.client.force_authenticate(self.d1)
        r = self.client.post(f'/api/orders/{o.pk}/delivery-status/', {'status': 'delivered'}, format='json')
        self.assertEqual(r.status_code, 404)

    def test_driver_sees_fixed_qr_accounts_without_internal_fields(self):
        self.client.force_authenticate(self.d1)
        r = self.client.get('/api/merchant-accounts/')
        self.assertEqual(r.status_code, 200)
        self.assertNotIn('merchant_reference', r.data[0])


def _image(name='doc.png'):
    import io
    from django.core.files.uploadedfile import SimpleUploadedFile
    from PIL import Image
    buf = io.BytesIO()
    Image.new('RGB', (10, 10), 'white').save(buf, 'PNG')
    return SimpleUploadedFile(name, buf.getvalue(), content_type='image/png')


class DriverFileTests(BaseCase):
    def registration_payload(self):
        expiry = (timezone.localdate() + timedelta(days=365)).isoformat()
        return {
            'role': 'driver',
            'first_name': 'Moussa',
            'last_name': 'Diop',
            'username': 'nouveau-livreur',
            'phone': '771234567',
            'password': '7w!KfQ91$zNx',
            'matricule': 'DK-1234-AA',
            'zone': 'Dakar',
            'photo': _image('photo.png'),
            'cni': _image('cni.png'),
            'cni_number': '123456789',
            'cni_expires_on': expiry,
            'carte_grise': _image('carte-grise.png'),
            'carte_grise_number': 'CG-1234-AA',
            'assurance': _image('assurance.png'),
            'assurance_number': 'ASS-1234',
            'assurance_expires_on': expiry,
        }

    def test_driver_registration_does_not_require_a_license(self):
        response = self.client.post(
            '/api/auth/register/',
            self.registration_payload(),
            format='multipart',
        )

        self.assertEqual(response.status_code, 201, response.data)
        driver = User.objects.get(username='nouveau-livreur')
        self.assertFalse(driver.documents.filter(kind='permis').exists())
        self.client.force_authenticate(self.admin)
        self.assertNotIn('permis', self.client.get(f'/api/users/{driver.pk}/').data['missing_documents'])

    def test_partially_filled_optional_license_is_rejected(self):
        payload = self.registration_payload()
        payload['permis_number'] = 'P-123'

        response = self.client.post('/api/auth/register/', payload, format='multipart')

        self.assertEqual(response.status_code, 400)
        self.assertIn('permis', response.data)
        self.assertIn('permis_expires_on', response.data)

    def test_admin_uploads_document_and_missing_list_shrinks(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post('/api/driver-documents/', {'driver': self.d1.pk, 'kind': 'cni', 'number': '1 751 1990 01234', 'file': _image()}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        u = self.client.get(f'/api/users/{self.d1.pk}/').data
        self.assertEqual(len(u['documents']), 1)
        self.assertNotIn('cni', u['missing_documents'])
        self.assertNotIn('permis', u['missing_documents'])

    def test_driver_cannot_access_documents(self):
        self.client.force_authenticate(self.d1)
        self.assertEqual(self.client.get('/api/driver-documents/').status_code, 403)
        r = self.client.post('/api/driver-documents/', {'driver': self.d1.pk, 'kind': 'cni', 'file': _image()}, format='multipart')
        self.assertEqual(r.status_code, 403)

    def test_matricule_is_unique_and_uppercased(self):
        self.client.force_authenticate(self.admin)
        r = self.client.patch(f'/api/users/{self.d1.pk}/', {'matricule': 'dk-1234-a'}, format='json')
        self.assertEqual(r.data['matricule'], 'DK-1234-A')
        r = self.client.patch(f'/api/users/{self.d2.pk}/', {'matricule': 'DK-1234-A'}, format='json')
        self.assertEqual(r.status_code, 400)


class AssistantTests(BaseCase):
    def test_public_chat_requires_provider_consent(self):
        response = self.client.post('/api/assistant/chat/', {
            'message': 'Où est mon colis ?', 'consent': False,
        }, format='json')
        self.assertEqual(response.status_code, 400)

    @patch('core.views.assistant.answer')
    def test_public_tracking_context_is_verified_and_minimal(self, mock_answer):
        order = self.order(3000)
        mock_answer.return_value = {
            'reply': 'Votre colis est en route.',
            'action': {'type': 'assign_driver', 'data': {'order_id': order.pk, 'driver_id': self.d1.pk}},
        }
        response = self.client.post('/api/assistant/chat/', {
            'message': 'Où est mon colis ?', 'consent': True,
            'order_id': order.pk, 'phone': self.cust.phone,
        }, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['action']['type'], 'none')
        context = mock_answer.call_args.kwargs['context']['verified_delivery']
        self.assertEqual(context['delivery_status'], order.delivery_status)
        self.assertNotIn('phone', str(context))
        self.assertNotIn('name', str(context))
        self.assertNotIn('address', str(context))

    @patch('core.views.assistant.answer')
    def test_admin_action_changes_order_only_after_confirmation(self, mock_answer):
        mock_answer.return_value = {
            'reply': 'Je propose de créer la commande.',
            'action': {
                'type': 'create_order',
                'data': {
                    'customer_name': 'Mame', 'phone': '771234567', 'address': 'Dakar',
                    'delivery_zone': self.zone.pk,
                    'pickup_name': 'Boutique Mame', 'pickup_phone': '771234567',
                    'pickup_address': 'Plateau, Dakar', 'pickup_latitude': 14.69,
                    'pickup_longitude': -17.44,
                },
            },
        }
        self.client.force_authenticate(self.admin)
        response = self.client.post('/api/assistant/chat/', {
            'message': 'Prépare une nouvelle commande.', 'consent': True,
        }, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Order.objects.count(), 0)

        confirmed = self.client.post('/api/assistant/execute/', {
            'action': 'create_order',
            'data': mock_answer.return_value['action']['data'],
        }, format='json')
        self.assertEqual(confirmed.status_code, 201, confirmed.data)
        self.assertEqual(Order.objects.count(), 1)
        self.assertTrue(AuditLog.objects.filter(action='order.created').exists())

    def test_driver_cannot_confirm_assistant_actions(self):
        self.client.force_authenticate(self.d1)
        response = self.client.post('/api/assistant/execute/', {
            'action': 'change_delivery_status',
            'data': {'order_id': 1, 'status': 'delivered'},
        }, format='json')
        self.assertEqual(response.status_code, 403)


class AutomaticDispatchTests(BaseCase):
    def public_order_payload(self):
        return {
            'pickup_name': 'Boutique Awa',
            'pickup_phone': '771234567',
            'pickup_address': 'Plateau, Dakar',
            'pickup_latitude': 14.6928,
            'pickup_longitude': -17.4467,
            'customer_name': 'Aminata',
            'customer_phone': '781234567',
            'customer_address': 'Médina, Dakar',
            'dropoff_latitude': 14.708,
            'dropoff_longitude': -17.46,
            'items_description': 'Un colis',
            'delivery_zone': self.zone.pk,
        }

    def make_available(self, driver, latitude, longitude):
        driver.is_available = True
        driver.latitude = latitude
        driver.longitude = longitude
        driver.location_updated_at = timezone.now()
        driver.save(update_fields=['is_available', 'latitude', 'longitude', 'location_updated_at'])

    def test_public_order_needs_complete_details_and_pickup_coordinates(self):
        invalid = self.public_order_payload()
        invalid.pop('pickup_latitude')
        response = self.client.post('/api/public/orders/', invalid, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)

        invalid = self.public_order_payload()
        invalid.pop('dropoff_longitude')
        response = self.client.post('/api/public/orders/', invalid, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)

        payload = self.public_order_payload()
        payload.pop('items_description')
        response = self.client.post('/api/public/orders/', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        order = Order.objects.get(pk=response.data['id'])
        self.assertEqual(order.delivery_status, Order.DeliveryStatus.CREATED)
        self.assertEqual(order.pickup_address, 'Plateau, Dakar')
        self.assertEqual(order.dropoff_latitude, 14.708)
        self.assertEqual(order.items_description, '')
        self.assertEqual(order.amount, 2000)
        self.assertEqual(order.delivery_fee, 2000)
        self.assertEqual(order.delivery_zone, self.zone)
        self.assertIsNone(order.driver_id)

    def test_admin_configured_pickup_is_used_for_automatic_dispatch(self):
        self.client.force_authenticate(self.admin)
        response = self.client.get('/api/pickup-location/')
        self.assertFalse(response.data['configured'])
        response = self.client.put('/api/pickup-location/', {
            'name': 'Boutique Awa',
            'phone': '771234567',
            'address': 'Plateau, Dakar',
            'latitude': 14.6928,
            'longitude': -17.4467,
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data['configured'])
        self.assertEqual(PickupLocation.objects.count(), 1)

        self.make_available(self.d1, 14.70, -17.45)
        self.make_available(self.d2, 14.6929, -17.4468)
        response = self.client.post('/api/orders/', {
            'customer': self.cust.pk,
            'items_description': 'Un colis',
            'delivery_zone': self.zone.pk,
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        order = Order.objects.get(pk=response.data['id'])
        self.assertEqual(order.pickup_address, 'Plateau, Dakar')
        offer = DeliveryOffer.objects.get(order=order, status=DeliveryOffer.Status.OFFERED)
        self.assertEqual(offer.driver, self.d2)
        self.assertIsNone(order.driver_id)

    def test_unassigned_admin_order_requires_a_configured_pickup(self):
        self.client.force_authenticate(self.admin)
        response = self.client.post('/api/orders/', {
            'customer': self.cust.pk,
            'items_description': 'Un colis',
            'delivery_zone': self.zone.pk,
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)

    def test_nearest_available_driver_gets_offer_and_must_accept(self):
        order = self.order(5000)
        order.pickup_latitude = 14.6928
        order.pickup_longitude = -17.4467
        order.pickup_address = 'Plateau, Dakar'
        order.save()
        self.make_available(self.d1, 14.70, -17.45)
        self.make_available(self.d2, 14.6929, -17.4468)

        process_dispatch()
        offer = DeliveryOffer.objects.get(order=order)
        self.assertEqual(offer.driver, self.d2)
        order.refresh_from_db()
        self.assertIsNone(order.driver_id)

        self.client.force_authenticate(self.d2)
        response = self.client.post(
            f'/api/driver/offers/{offer.pk}/respond/', {'accepted': True}, format='json'
        )
        self.assertEqual(response.status_code, 200, response.data)
        order.refresh_from_db()
        self.assertEqual(order.driver, self.d2)
        self.assertEqual(order.delivery_status, Order.DeliveryStatus.ASSIGNED)

    def test_expired_offer_is_replaced_by_next_driver(self):
        order = self.order(5000)
        order.pickup_latitude = 14.6928
        order.pickup_longitude = -17.4467
        order.save()
        self.make_available(self.d1, 14.6929, -17.4468)
        self.make_available(self.d2, 14.70, -17.45)

        process_dispatch()
        first = DeliveryOffer.objects.get(order=order)
        self.assertEqual(first.driver, self.d1)
        first.expires_at = timezone.now() - timedelta(seconds=1)
        first.save(update_fields=['expires_at'])

        process_dispatch()
        first.refresh_from_db()
        second = DeliveryOffer.objects.get(order=order, status=DeliveryOffer.Status.OFFERED)
        self.assertEqual(first.status, DeliveryOffer.Status.EXPIRED)
        self.assertEqual(second.driver, self.d2)


class OpenOrdersAndRetryTests(BaseCase):
    make_available = AutomaticDispatchTests.make_available

    def waiting_order(self):
        order = self.order(2000)
        order.pickup_latitude, order.pickup_longitude = 14.6928, -17.4467
        order.save()
        return order

    def test_refused_order_is_offered_again_after_retry_delay(self):
        order = self.waiting_order()
        self.make_available(self.d1, 14.6929, -17.4468)
        process_dispatch()
        offer = DeliveryOffer.objects.get(order=order)
        self.client.force_authenticate(self.d1)
        self.client.post(f'/api/driver/offers/{offer.pk}/respond/', {'accepted': False}, format='json')
        # Juste après le refus : seul livreur disponible, il n'est pas relancé tout de suite.
        process_dispatch()
        self.assertFalse(DeliveryOffer.objects.filter(order=order, status='offered').exists())
        # Après le délai de relance, la commande lui est reproposée au lieu de rester bloquée.
        offer.refresh_from_db()
        offer.responded_at = timezone.now() - dispatch.RETRY_AFTER - timedelta(seconds=1)
        offer.save(update_fields=['responded_at'])
        process_dispatch()
        self.assertEqual(DeliveryOffer.objects.get(order=order, status='offered').driver, self.d1)

    def test_available_driver_sees_and_takes_open_order_first_come_first_served(self):
        order = self.waiting_order()
        self.make_available(self.d1, 14.70, -17.45)
        self.make_available(self.d2, 14.6929, -17.4468)
        process_dispatch()  # une proposition part vers d2, le plus proche

        self.client.force_authenticate(self.d1)
        listing = self.client.get('/api/driver/open-orders/')
        self.assertEqual(listing.status_code, 200)
        self.assertEqual([o['id'] for o in listing.data['orders']], [order.pk])
        self.assertNotIn('customer_phone', listing.data['orders'][0])

        taken = self.client.post(f'/api/driver/open-orders/{order.pk}/take/')
        self.assertEqual(taken.status_code, 200, taken.data)
        order.refresh_from_db()
        self.assertEqual(order.driver, self.d1)
        self.assertEqual(order.delivery_status, Order.DeliveryStatus.ASSIGNED)
        # La proposition faite à d2 est close : il ne peut plus accepter.
        self.assertFalse(DeliveryOffer.objects.filter(order=order, status='offered').exists())

        self.client.force_authenticate(self.d2)
        again = self.client.post(f'/api/driver/open-orders/{order.pk}/take/')
        self.assertEqual(again.status_code, 409)
        order.refresh_from_db()
        self.assertEqual(order.driver, self.d1)

    def test_unavailable_or_busy_driver_cannot_take_open_order(self):
        order = self.waiting_order()
        self.client.force_authenticate(self.d1)
        self.assertEqual(self.client.get('/api/driver/open-orders/').data['orders'], [])
        self.assertEqual(self.client.post(f'/api/driver/open-orders/{order.pk}/take/').status_code, 409)

        self.make_available(self.d1, 14.6929, -17.4468)
        busy = self.order(2000, driver=self.d1)
        busy.delivery_status = Order.DeliveryStatus.ASSIGNED
        busy.save()
        self.assertTrue(self.client.get('/api/driver/open-orders/').data['busy'])
        self.assertEqual(self.client.post(f'/api/driver/open-orders/{order.pk}/take/').status_code, 409)
        order.refresh_from_db()
        self.assertIsNone(order.driver_id)

    def test_admin_cannot_use_driver_open_orders(self):
        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.get('/api/driver/open-orders/').status_code, 403)


class DeliveryZoneTariffTests(BaseCase):
    def test_public_zone_list_hides_inactive_zones_and_writes_are_admin_only(self):
        inactive = DeliveryZone.objects.create(name='Inactive', fee=2500, is_active=False)
        response = self.client.get('/api/delivery-zones/')
        self.assertEqual([zone['id'] for zone in response.data], [self.zone.pk])
        self.assertEqual(self.client.post('/api/delivery-zones/', {}, format='json').status_code, 401)
        self.client.force_authenticate(self.admin)
        response = self.client.post('/api/delivery-zones/', {
            'name': 'Médina',
            'fee': 499,
            'is_active': True,
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertFalse(DeliveryZone.objects.filter(name='Médina').exists())
        self.assertTrue(inactive.pk)

    def test_admin_order_uses_active_zone_fee_and_keeps_snapshot_for_qr_match(self):
        self.client.force_authenticate(self.admin)
        response = self.client.post('/api/orders/', {
            'customer': self.cust.pk,
            'items_description': 'Un colis',
            'items_amount': 4000,  # ancien champ : désormais ignoré, il ne doit pas gonfler le prix
            'delivery_zone': self.zone.pk,
            'driver': self.d1.pk,
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        order = Order.objects.get(pk=response.data['id'])
        self.assertEqual(order.amount, 2000)
        self.assertEqual(order.items_amount, 0)
        self.assertEqual(order.delivery_fee, 2000)
        self.assertEqual(response.data['delivery_zone_name'], 'Dakar')

        self.client.patch(f'/api/delivery-zones/{self.zone.pk}/', {'fee': 3500}, format='json')
        order.refresh_from_db()
        self.assertEqual(order.delivery_fee, 2000)
        self.assertEqual(order.amount, 2000)
        matched = self.client.post(
            '/api/transactions/import/', self.payload('ZONE-QR', 2000), format='json'
        )
        self.assertEqual(matched.data['status'], 'matched')
        order.refresh_from_db()
        self.assertEqual(order.payment_status, Order.PaymentStatus.CONFIRMED)

    def test_inactive_zone_cannot_be_used_for_a_public_order(self):
        self.zone.is_active = False
        self.zone.save(update_fields=['is_active'])
        response = self.client.post('/api/public/orders/', {
            'pickup_name': 'Boutique Awa',
            'pickup_phone': '771234567',
            'pickup_address': 'Plateau, Dakar',
            'pickup_latitude': 14.6928,
            'pickup_longitude': -17.4467,
            'customer_name': 'Aminata',
            'customer_phone': '781234567',
            'customer_address': 'Médina, Dakar',
            'dropoff_latitude': 14.708,
            'dropoff_longitude': -17.46,
            'items_description': 'Un colis',
            'delivery_zone': self.zone.pk,
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)

    def test_public_tracking_shows_trip_points_and_live_driver_only(self):
        order = self.order(3000, self.d1)
        order.pickup_latitude, order.pickup_longitude = 14.69, -17.44
        order.dropoff_latitude, order.dropoff_longitude = 14.70, -17.45
        order.delivery_status = Order.DeliveryStatus.ASSIGNED
        order.save()
        self.d1.is_available = True
        self.d1.latitude, self.d1.longitude = 14.695, -17.445
        self.d1.location_updated_at = timezone.now()
        self.d1.save()
        DeliveryEvent.objects.create(order=order, status=Order.DeliveryStatus.ASSIGNED, author=self.d1)

        response = self.client.post('/api/tracking/', {
            'order_id': order.pk, 'phone': self.cust.phone,
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['pickup_latitude'], 14.69)
        self.assertEqual(response.data['dropoff_longitude'], -17.45)
        self.assertEqual(response.data['driver_latitude'], 14.695)
        self.assertTrue(response.data['can_cancel'])
        self.assertIsNotNone(response.data['pickup_assigned_at'])
        live = self.client.post('/api/tracking/live/', {
            'token': response.data['live_token'],
        }, format='json')
        self.assertEqual(live.status_code, 200, live.data)
        self.assertEqual(live.data['driver_latitude'], 14.695)

        self.d1.location_updated_at = timezone.now() - dispatch.LOCATION_MAX_AGE - timedelta(seconds=1)
        self.d1.save(update_fields=['location_updated_at'])
        stale = self.client.post('/api/tracking/', {
            'order_id': order.pk, 'phone': self.cust.phone,
        }, format='json')
        self.assertIsNone(stale.data['driver_latitude'])

    def test_public_tracking_shows_driver_contact_only_during_mission(self):
        self.d1.first_name, self.d1.phone = 'Moussa', '771112233'
        self.d1.save()
        order = self.order(3000, self.d1)
        creds = {'order_id': order.pk, 'phone': self.cust.phone}

        for status_value, visible in [(Order.DeliveryStatus.ASSIGNED, True),
                                      (Order.DeliveryStatus.ON_THE_WAY, True),
                                      (Order.DeliveryStatus.DELIVERED, False)]:
            order.delivery_status = status_value
            order.save(update_fields=['delivery_status'])
            data = self.client.post('/api/tracking/', creds, format='json').data
            self.assertEqual(data['driver_phone'], '771112233' if visible else '', status_value)
            self.assertEqual(bool(data['driver_name']), visible, status_value)

        unassigned = self.order(2000)
        data = self.client.post('/api/tracking/', {'order_id': unassigned.pk, 'phone': self.cust.phone},
                                format='json').data
        self.assertEqual(data['driver_phone'], '')

    def test_customer_can_cancel_before_pickup_with_reason(self):
        order = self.order(3000)
        response = self.client.post('/api/tracking/cancel/', {
            'order_id': order.pk,
            'phone': self.cust.phone,
            'reason': 'Je ne suis plus disponible.',
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        order.refresh_from_db()
        self.assertEqual(order.delivery_status, Order.DeliveryStatus.CANCELLED)
        self.assertEqual(order.events.last().note, 'Je ne suis plus disponible.')

        blocked = self.client.post('/api/tracking/cancel/', {
            'order_id': order.pk, 'phone': self.cust.phone, 'reason': 'Deuxième demande',
        }, format='json')
        self.assertEqual(blocked.status_code, 409)

        order.delivery_status = Order.DeliveryStatus.PICKED_UP
        order.save(update_fields=['delivery_status'])
        delivered = self.client.post('/api/tracking/cancel/', {
            'order_id': order.pk, 'phone': self.cust.phone, 'reason': 'Trop tard',
        }, format='json')
        self.assertEqual(delivered.status_code, 409)

    def test_customer_feedback_is_saved_and_audited(self):
        order = self.order(3000)
        response = self.client.post('/api/tracking/feedback/', {
            'order_id': order.pk,
            'phone': self.cust.phone,
            'category': CustomerFeedback.Category.PICKUP_DELAY,
            'message': 'Le livreur a mis longtemps à arriver.',
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(order.feedbacks.get().message, 'Le livreur a mis longtemps à arriver.')
        self.assertTrue(AuditLog.objects.filter(action='customer.feedback.submitted').exists())
        self.client.force_authenticate(self.admin)
        listed = self.client.get('/api/orders/')
        admin_order = next(item for item in listed.data if item['id'] == order.pk)
        self.assertEqual(admin_order['feedbacks'][0]['category_label'], 'Récupération trop longue')

    def test_driver_can_refuse_assigned_mission_with_reason(self):
        order = self.order(3000, self.d1)
        order.delivery_status = Order.DeliveryStatus.ASSIGNED
        order.save()
        offer = DeliveryOffer.objects.create(
            order=order,
            driver=self.d1,
            status=DeliveryOffer.Status.ACCEPTED,
            expires_at=timezone.now() + timedelta(minutes=2),
            responded_at=timezone.now(),
        )
        self.client.force_authenticate(self.d1)
        response = self.client.post(f'/api/orders/{order.pk}/refuse/', {
            'reason': 'Panne de moto.',
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        order.refresh_from_db()
        offer.refresh_from_db()
        self.assertIsNone(order.driver_id)
        self.assertEqual(order.delivery_status, Order.DeliveryStatus.CREATED)
        self.assertEqual(offer.status, DeliveryOffer.Status.REJECTED)
        self.assertEqual(order.events.last().note, 'Panne de moto.')

    def test_admin_can_release_order_after_five_minutes_and_alert_is_visible(self):
        order = self.order(3000, self.d1)
        order.delivery_status = Order.DeliveryStatus.ASSIGNED
        order.pickup_latitude, order.pickup_longitude = 14.69, -17.44
        order.save()
        assigned = DeliveryEvent.objects.create(
            order=order,
            status=Order.DeliveryStatus.ASSIGNED,
            author=self.d1,
        )
        DeliveryEvent.objects.filter(pk=assigned.pk).update(
            created_at=timezone.now() - timedelta(minutes=6),
        )
        self.client.force_authenticate(self.admin)
        listed = self.client.get('/api/orders/')
        flagged = next(item for item in listed.data if item['id'] == order.pk)
        self.assertTrue(flagged['pickup_overdue'])
        response = self.client.post(f'/api/orders/{order.pk}/release/', {
            'reason': 'Retard de récupération.',
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        order.refresh_from_db()
        self.assertIsNone(order.driver_id)
        self.assertEqual(order.delivery_status, Order.DeliveryStatus.CREATED)


class ResetSuperuserCommandTests(APITestCase):
    def test_does_nothing_without_flag(self):
        from django.core.management import call_command
        with patch.dict('os.environ', {'DJANGO_SUPERUSER_USERNAME': 'boss',
                                       'DJANGO_SUPERUSER_PASSWORD': 'NouveauMdp2026!'}, clear=False):
            import os
            os.environ.pop('DJANGO_SUPERUSER_RESET', None)
            call_command('reset_superuser')
        self.assertFalse(User.objects.filter(username='boss').exists())

    def test_resets_existing_superuser_password(self):
        from django.core.management import call_command
        User.objects.create_superuser('boss', password='AncienMdp2026!')
        with patch.dict('os.environ', {'DJANGO_SUPERUSER_RESET': '1', 'DJANGO_SUPERUSER_USERNAME': 'boss',
                                       'DJANGO_SUPERUSER_PASSWORD': 'NouveauMdp2026!'}):
            call_command('reset_superuser')
        user = User.objects.get(username='boss')
        self.assertTrue(user.check_password('NouveauMdp2026!'))
        self.assertTrue(user.is_active and user.is_superuser and user.is_staff)

    def test_short_password_is_skipped_without_breaking_build(self):
        from django.core.management import call_command
        User.objects.create_superuser('boss', password='AncienMdp2026!')
        with patch.dict('os.environ', {'DJANGO_SUPERUSER_RESET': '1', 'DJANGO_SUPERUSER_USERNAME': 'boss',
                                       'DJANGO_SUPERUSER_PASSWORD': 'court123'}):
            call_command('reset_superuser')
        self.assertTrue(User.objects.get(username='boss').check_password('AncienMdp2026!'))


class DeliveryZoneMapTests(BaseCase):
    """La zone (et donc le tarif) suit le point de livraison placé sur la carte."""
    public_order_payload = AutomaticDispatchTests.public_order_payload

    def setUp(self):
        super().setUp()
        from django.core.cache import cache
        cache.clear()  # remet à zéro la limite de 5 commandes publiques par heure
        # self.zone « Dakar » (2000) : grand cercle ; Plateau (3000) : petit cercle inclus dedans.
        self.zone.center_latitude, self.zone.center_longitude, self.zone.radius_km = 14.72, -17.46, 15
        self.zone.save()
        self.plateau = DeliveryZone.objects.create(name='Plateau', fee=3000, center_latitude=14.668,
                                                   center_longitude=-17.433, radius_km=1.5)

    def post(self, **changes):
        payload = {**self.public_order_payload(), **changes}
        return self.client.post('/api/public/orders/', payload, format='json')

    def test_zone_is_detected_from_dropoff_point_without_choice(self):
        response = self.post(delivery_zone=None, dropoff_latitude=14.669, dropoff_longitude=-17.434)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['delivery_zone'], 'Plateau')  # le plus petit cercle gagne
        self.assertEqual(response.data['amount'], 3000)

    def test_map_overrides_a_cheaper_zone_chosen_by_hand(self):
        response = self.post(delivery_zone=self.zone.pk, dropoff_latitude=14.669, dropoff_longitude=-17.434)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(Order.objects.get(pk=response.data['id']).delivery_zone, self.plateau)

    def test_point_outside_every_zone_is_refused(self):
        response = self.post(dropoff_latitude=14.79, dropoff_longitude=-16.93)  # Thiès
        self.assertEqual(response.status_code, 400)
        self.assertIn('en dehors', str(response.data['delivery_zone']))
        self.assertEqual(Order.objects.count(), 0)

    def test_zone_without_circle_can_still_be_chosen_by_hand(self):
        hors = DeliveryZone.objects.create(name='Hors Dakar', fee=5000)
        response = self.post(delivery_zone=hors.pk, dropoff_latitude=14.79, dropoff_longitude=-16.93)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['amount'], 5000)

    def test_admin_must_give_both_center_and_radius(self):
        self.client.force_authenticate(self.admin)
        response = self.client.post('/api/delivery-zones/', {'name': 'Pikine', 'fee': 2500,
                                                             'center_latitude': 14.75}, format='json')
        self.assertEqual(response.status_code, 400)
        response = self.client.post('/api/delivery-zones/', {'name': 'Pikine', 'fee': 2500, 'center_latitude': 14.75,
                                                             'center_longitude': -17.39, 'radius_km': 3}, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        zones = {z['name']: z for z in self.client.get('/api/delivery-zones/').data}
        self.assertEqual(zones['Pikine']['radius_km'], 3)


class LoginViewTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user('Bamba', password='MotDePasse2026!', role=User.Role.ADMIN)

    def test_pending_account_gets_clear_message(self):
        self.user.is_active = False
        self.user.save()
        r = self.client.post('/api/auth/login/', {'username': 'Bamba', 'password': 'MotDePasse2026!'}, format='json')
        self.assertEqual(r.status_code, 403)
        self.assertIn('attente de validation', r.data['detail'])

    def test_pending_account_with_wrong_password_reveals_nothing(self):
        self.user.is_active = False
        self.user.save()
        r = self.client.post('/api/auth/login/', {'username': 'Bamba', 'password': 'mauvais-mdp-123'}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_login_ignores_case_and_spaces(self):
        r = self.client.post('/api/auth/login/', {'username': ' bamba ', 'password': 'MotDePasse2026!'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertIn('token', r.data)

    def test_wrong_password_rejected(self):
        r = self.client.post('/api/auth/login/', {'username': 'Bamba', 'password': 'faux-faux-faux'}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_locked_after_repeated_failures_even_with_right_password(self):
        """Protection anti force brute (django-axes) : au-delà de la limite, même le bon mot
        de passe est refusé pendant la période de blocage."""
        from django.conf import settings
        for _ in range(settings.AXES_FAILURE_LIMIT):
            r = self.client.post('/api/auth/login/', {'username': 'Bamba', 'password': 'faux-faux-faux'}, format='json')
            self.assertEqual(r.status_code, 400)
        r = self.client.post('/api/auth/login/', {'username': 'Bamba', 'password': 'MotDePasse2026!'}, format='json')
        self.assertEqual(r.status_code, 403)


class AdminUrlTests(APITestCase):
    def test_admin_path_is_configurable(self):
        """Par défaut (sans DJANGO_ADMIN_PATH), le panneau reste sur /admin/ pour le développement local ;
        une variable d'environnement permet de le déplacer en production (voir render.yaml)."""
        from django.conf import settings
        from django.urls import reverse
        self.assertEqual(settings.ADMIN_URL_PATH, 'admin/')
        self.assertEqual(reverse('admin:login'), '/admin/login/')


class DispatchTransactionTests(TransactionTestCase):
    """PostgreSQL refuse SELECT ... FOR UPDATE hors transaction (SQLite l'ignore) : on le vérifie ici."""

    def test_process_dispatch_runs_inside_a_transaction(self):
        from django.db import transaction
        from core import dispatch
        seen = []
        real_now = dispatch.timezone.now

        def spy_now():
            seen.append(transaction.get_autocommit())
            return real_now()
        with patch.object(dispatch.timezone, 'now', spy_now):
            dispatch.process_dispatch()
        self.assertTrue(seen)
        self.assertFalse(seen[0], 'process_dispatch doit être exécuté dans transaction.atomic')


class GeocodeViewTests(APITestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()

    def test_reverse_falls_back_to_nominatim_when_photon_fails(self):
        from urllib.error import URLError
        from core import geocoding

        def fake_get(url):
            if 'photon' in url:
                raise URLError('503')
            return {'lat': '14.745', 'lon': '-17.47', 'name': 'Marché HLM',
                    'address': {'suburb': 'Grand Yoff', 'city': 'Dakar', 'country': 'Sénégal'}}
        with patch.object(geocoding, '_get', fake_get):
            r = self.client.get('/api/geocode/', {'lat': '14.745', 'lon': '-17.47'})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['label'], 'Marché HLM, Grand Yoff, Dakar, Sénégal')

    def test_search_uses_photon(self):
        from core import geocoding
        feature = {'properties': {'name': 'Grand Yoff', 'city': 'Dakar', 'country': 'Sénégal'},
                   'geometry': {'coordinates': [-17.45, 14.73]}}
        with patch.object(geocoding, '_get', lambda url: {'features': [feature]}):
            r = self.client.get('/api/geocode/', {'q': 'Grand Yoff'})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['results'][0]['latitude'], 14.73)

    def test_all_services_down_returns_503(self):
        from urllib.error import URLError
        from core import geocoding

        def down(url):
            raise URLError('down')
        with patch.object(geocoding, '_get', down):
            r = self.client.get('/api/geocode/', {'lat': '14.7', 'lon': '-17.4'})
        self.assertEqual(r.status_code, 503)

    def test_invalid_coordinates(self):
        self.assertEqual(self.client.get('/api/geocode/', {'lat': 'abc', 'lon': '1'}).status_code, 400)


class DakarZonesAndHealthTests(BaseCase):
    keep_seed_zones = True

    def test_migration_created_inactive_dakar_zones_with_circles(self):
        plateau = DeliveryZone.objects.get(name='Plateau')
        self.assertFalse(plateau.is_active)
        self.assertEqual(plateau.fee, 2000)
        self.assertIsNotNone(plateau.radius_km)
        self.assertGreaterEqual(DeliveryZone.objects.filter(radius_km__isnull=False).count(), 26)

    def test_inactive_zones_are_not_detected_until_activated(self):
        from core.dispatch import zone_for_point
        self.assertIsNone(zone_for_point(14.6713, -17.4375))
        DeliveryZone.objects.filter(name__in=['Plateau', 'Dakar – autres quartiers']).update(is_active=True)
        self.assertEqual(zone_for_point(14.6713, -17.4375).name, 'Plateau')
        self.assertEqual(zone_for_point(14.7397, -17.4902).name, 'Dakar – autres quartiers')

    def test_admin_order_keeps_dropoff_point(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post('/api/orders/', {'customer': self.cust.pk, 'delivery_zone': self.zone.pk, 'driver': self.d1.pk,
                                              'dropoff_latitude': 14.75, 'dropoff_longitude': -17.44}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        order = Order.objects.get(pk=r.data['id'])
        self.assertEqual((order.dropoff_latitude, order.dropoff_longitude), (14.75, -17.44))

    def test_health_endpoint_is_public_and_runs_tasks(self):
        with patch('core.views.process_dispatch') as dispatch_mock, \
                patch('core.views.notify_overdue_pickups') as overdue_mock:
            r = self.client.get('/api/health/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['status'], 'ok')
        dispatch_mock.assert_called_once()
        overdue_mock.assert_called_once()

    def test_health_endpoint_survives_task_errors(self):
        with patch('core.views.process_dispatch', side_effect=RuntimeError('boom')):
            r = self.client.get('/api/health/')
        self.assertEqual(r.status_code, 200)


class DocumentReadTests(APITestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()

    def image(self, name='cni.png'):
        import io
        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image
        buffer = io.BytesIO()
        Image.new('RGB', (20, 12), 'white').save(buffer, 'PNG')
        return SimpleUploadedFile(name, buffer.getvalue(), content_type='image/png')

    def gemini_reply(self, output):
        import io
        import json
        body = json.dumps({'candidates': [{'content': {'parts': [{'text': json.dumps(output)}]}}]}).encode()
        response = io.BytesIO(body)
        response.__enter__ = lambda *a: response
        response.__exit__ = lambda *a: False
        return response

    @override_settings(GEMINI_API_KEY='test-key')
    def test_cni_fields_are_read_and_cleaned(self):
        reply = self.gemini_reply({'readable': True, 'number': ' 1 234  5678 90123 ', 'expires_on': '2031-05-20',
                                   'first_name': 'cheikh ahmadou bamba', 'last_name': 'ndaw', 'matricule': 'X'})
        with patch('core.gemini.urllib.request.urlopen', return_value=reply) as urlopen:
            r = self.client.post('/api/auth/read-document/', {'kind': 'cni', 'file': self.image(),
                                                              'back_file': self.image('verso.png')})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data, {'readable': True, 'number': '1 234 5678 90123', 'expires_on': '2031-05-20',
                                  'first_name': 'Cheikh Ahmadou Bamba', 'last_name': 'NDAW'})
        sent = urlopen.call_args[0][0]
        self.assertEqual(sent.get_header('X-goog-api-key'), 'test-key')
        self.assertNotIn('test-key', sent.full_url)

    @override_settings(GEMINI_API_KEY='test-key')
    def test_carte_grise_returns_matricule_and_ignores_bad_date(self):
        reply = self.gemini_reply({'readable': True, 'number': 'CG-778', 'expires_on': '20/05/2031',
                                   'first_name': '', 'last_name': '', 'matricule': 'dk-1234-ab'})
        with patch('core.gemini.urllib.request.urlopen', return_value=reply):
            r = self.client.post('/api/auth/read-document/', {'kind': 'carte_grise', 'file': self.image()})
        self.assertEqual(r.data, {'readable': True, 'number': 'CG-778', 'matricule': 'DK-1234-AB'})

    @override_settings(GEMINI_API_KEY='test-key')
    def test_unreadable_document(self):
        reply = self.gemini_reply({'readable': False, 'number': '', 'expires_on': '', 'first_name': '',
                                   'last_name': '', 'matricule': ''})
        with patch('core.gemini.urllib.request.urlopen', return_value=reply):
            r = self.client.post('/api/auth/read-document/', {'kind': 'permis', 'file': self.image()})
        self.assertEqual(r.data, {'readable': False})

    @override_settings(GEMINI_API_KEY='')
    def test_not_configured_returns_503(self):
        r = self.client.post('/api/auth/read-document/', {'kind': 'cni', 'file': self.image()})
        self.assertEqual(r.status_code, 503)

    def test_rejects_non_image_and_unknown_kind(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        r = self.client.post('/api/auth/read-document/', {'kind': 'cni',
                                                          'file': SimpleUploadedFile('a.txt', b'hello', 'text/plain')})
        self.assertEqual(r.status_code, 400)
        r = self.client.post('/api/auth/read-document/', {'kind': 'photo', 'file': self.image()})
        self.assertEqual(r.status_code, 400)


class GeminiModelFallbackTests(APITestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()

    def test_pick_model_prefers_latest_stable_flash(self):
        from core.gemini import pick_model
        models = [
            {'name': 'models/gemini-4-hydrogen', 'supportedGenerationMethods': ['generateContent']},
            {'name': 'models/gemini-3-flash', 'supportedGenerationMethods': ['generateContent']},
            {'name': 'models/gemini-3.5-flash', 'supportedGenerationMethods': ['generateContent']},
            {'name': 'models/gemini-4-flash-preview', 'supportedGenerationMethods': ['generateContent']},
            {'name': 'models/gemini-3.5-flash-lite', 'supportedGenerationMethods': ['generateContent']},
            {'name': 'models/gemini-4-flash-image', 'supportedGenerationMethods': ['generateContent']},
            {'name': 'models/text-embedding-9', 'supportedGenerationMethods': ['embedContent']},
        ]
        self.assertEqual(pick_model(models), 'gemini-3.5-flash')

    @override_settings(GEMINI_API_KEY='k', GEMINI_MODEL='gemini-2.5-flash')
    def test_retired_model_switches_to_available_one(self):
        import io
        import json
        import urllib.error
        from core import gemini
        calls = []

        def fake_urlopen(request, timeout=None):
            calls.append(request.full_url)
            if 'gemini-2.5-flash:generateContent' in request.full_url:
                raise urllib.error.HTTPError(request.full_url, 404, 'Not Found', {},
                                             io.BytesIO(b'{"error":{"message":"model not found"}}'))
            if request.full_url.endswith('/models?pageSize=200'):
                body = {'models': [{'name': 'models/gemini-4-flash', 'supportedGenerationMethods': ['generateContent']}]}
            else:
                body = {'candidates': [{'content': {'parts': [{'thought': True, 'text': 'je réfléchis'},
                                                              {'text': '{"ok": true}'}]}}]}
            response = io.BytesIO(json.dumps(body).encode())
            response.__enter__ = lambda *a: response
            response.__exit__ = lambda *a: False
            return response
        with patch('core.gemini.urllib.request.urlopen', fake_urlopen):
            self.assertEqual(gemini.generate_json({'contents': []}), {'ok': True})
            self.assertEqual(gemini.generate_json({'contents': []}), {'ok': True})
        self.assertTrue(calls[-1].endswith('gemini-4-flash:generateContent'))
        self.assertEqual(sum('pageSize' in url for url in calls), 1)  # modèle gardé en cache
        self.assertFalse(any('key=' in url for url in calls))


class TrackingDriverCardTests(BaseCase):
    def setUp(self):
        super().setUp()
        from django.core.cache import cache
        cache.clear()
        self.d1.first_name, self.d1.last_name = 'Modou', 'Fall'
        self.d1.phone, self.d1.matricule, self.d1.zone = '771112233', 'DK-1234-AB', 'Médina'
        self.d1.save()

    def test_driver_card_during_mission_without_documents_numbers(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from core.models import DriverDocument
        DriverDocument.objects.create(driver=self.d1, kind='photo', uploaded_by=self.admin,
                                      file=SimpleUploadedFile('p.jpg', b'x', content_type='image/jpeg'))
        DriverDocument.objects.create(driver=self.d1, kind='cni', number='1755199501234', uploaded_by=self.admin,
                                      file=SimpleUploadedFile('c.jpg', b'x', content_type='image/jpeg'))
        order = self.order(2000, driver=self.d1)
        order.delivery_status = Order.DeliveryStatus.ASSIGNED
        order.save()
        r = self.client.post('/api/tracking/', {'order_id': order.id, 'phone': self.cust.phone}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['driver_name'], 'Modou Fall')
        self.assertEqual(r.data['driver_vehicle'], 'DK-1234-AB')
        self.assertTrue(r.data['driver_photo'])
        self.assertNotIn('1755199501234', str(r.data))

    def test_no_driver_card_after_delivery(self):
        order = self.order(2000, driver=self.d1)
        order.delivery_status = Order.DeliveryStatus.DELIVERED
        order.save()
        r = self.client.post('/api/tracking/', {'order_id': order.id, 'phone': self.cust.phone}, format='json')
        self.assertEqual((r.data['driver_name'], r.data['driver_vehicle'], r.data['driver_photo']), ('', '', None))

    @override_settings(CUSTOMER_SMS_ENABLED=False)
    def test_no_sms_when_disabled(self):
        from core.notifications import schedule_customer_notification
        order = self.order(2000)
        schedule_customer_notification(order, Order.DeliveryStatus.CREATED)
        self.assertFalse(order.notifications.exists())


@override_settings(PAYTECH_API_KEY='pk_test', PAYTECH_API_SECRET='sk_test', PAYTECH_ENV='test',
                   PUBLIC_APP_URL='https://site.example', PUBLIC_API_URL='https://api.example')
class PayTechTests(BaseCase):
    def setUp(self):
        super().setUp()
        from django.core.cache import cache
        cache.clear()

    def _paytech_response(self, body):
        import json as _json
        return BytesIO(_json.dumps(body).encode())

    def _start(self, order, method='wave'):
        with patch('core.paytech.urllib.request.urlopen') as urlopen:
            urlopen.return_value = self._paytech_response(
                {'success': 1, 'token': 'tok123', 'redirect_url': 'https://paytech.sn/payment/checkout/tok123'})
            r = self.client.post('/api/public/orders/pay/', {'order_id': order.id, 'phone': self.cust.phone,
                                                             'method': method}, format='json')
        return r, urlopen

    def _ipn(self, payment, event='sale_complete', price=None, secret='sk_test', **extra):
        import hashlib, hmac as _hmac
        price = str(int(payment.amount if price is None else price))
        sig = _hmac.new(secret.encode(), f'{price}|{payment.reference}|pk_test'.encode(), hashlib.sha256).hexdigest()
        data = {'type_event': event, 'ref_command': payment.reference, 'item_price': price,
                'final_item_price': price, 'payment_method': 'Wave', 'client_phone': '770000000',
                'token': payment.token, 'hmac_compute': sig, **extra}
        with patch('core.paytech.urllib.request.urlopen') as urlopen:
            urlopen.return_value = self._paytech_response({'success': 1})
            return self.client.post('/api/payments/paytech/ipn/', data)  # formulaire, comme PayTech

    def test_customer_gets_checkout_url_and_request_is_well_formed(self):
        import json as _json
        order = self.order(2000)
        r, urlopen = self._start(order)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['checkout_url'], 'https://paytech.sn/payment/checkout/tok123')
        req = urlopen.call_args.args[0]
        body = _json.loads(req.data)
        self.assertEqual(req.full_url, 'https://paytech.sn/api/payment/request-payment')
        self.assertEqual(req.get_header('Api_key'), 'pk_test')
        self.assertEqual((body['item_price'], body['currency'], body['target_payment'], body['env']),
                         (2000, 'XOF', 'Wave', 'test'))
        self.assertEqual(body['ipn_url'], 'https://api.example/api/payments/paytech/ipn/')
        self.assertEqual(body['success_url'], f'https://site.example/?suivi={order.id}&paiement=ok')

    def test_wrong_phone_cannot_start_payment(self):
        order = self.order(2000)
        r = self.client.post('/api/public/orders/pay/', {'order_id': order.id, 'phone': '779999999',
                                                         'method': 'wave'}, format='json')
        self.assertEqual(r.status_code, 404)

    @override_settings(PAYTECH_API_KEY='', PAYTECH_API_SECRET='')
    def test_disabled_without_keys(self):
        order = self.order(2000)
        r = self.client.post('/api/public/orders/pay/', {'order_id': order.id, 'phone': self.cust.phone,
                                                         'method': 'wave'}, format='json')
        self.assertEqual(r.status_code, 503)
        t = self.client.post('/api/tracking/', {'order_id': order.id, 'phone': self.cust.phone}, format='json')
        self.assertFalse(t.data['can_pay_online'])

    def test_signed_notification_confirms_order_once(self):
        from core.models import OnlinePayment
        order = self.order(2000)
        self._start(order)
        payment = OnlinePayment.objects.get(order=order)
        r = self._ipn(payment)
        self.assertEqual((r.status_code, r.data['result']), (200, 'payé'))
        order.refresh_from_db()
        self.assertEqual(order.payment_status, Order.PaymentStatus.CONFIRMED)
        tx = Transaction.objects.get(provider_reference=payment.reference)
        self.assertEqual((tx.status, tx.amount, tx.merchant_account.provider), ('matched', 2000, 'wave'))
        self.assertNotIn('hmac_compute', tx.raw_payload)
        again = self._ipn(payment)
        self.assertEqual(again.data['result'], 'déjà traité')
        self.assertEqual(Transaction.objects.count(), 1)

    def test_forged_or_altered_notifications_are_rejected(self):
        from core.models import OnlinePayment
        order = self.order(2000)
        self._start(order)
        payment = OnlinePayment.objects.get(order=order)
        self.assertEqual(self._ipn(payment, secret='devine').status_code, 403)
        self.assertEqual(self._ipn(payment, price=100).data['result'], 'montant différent')
        self.assertEqual(self._ipn(payment, hmac_compute='').status_code, 403)
        order.refresh_from_db()
        self.assertEqual(order.payment_status, Order.PaymentStatus.PENDING)

    def test_cancelled_payment_leaves_order_unpaid(self):
        from core.models import OnlinePayment
        order = self.order(2000)
        self._start(order)
        payment = OnlinePayment.objects.get(order=order)
        self.assertEqual(self._ipn(payment, event='sale_canceled').data['result'], 'annulé')
        order.refresh_from_db()
        self.assertEqual(order.payment_status, Order.PaymentStatus.PENDING)

    def test_paytech_status_check_can_veto(self):
        import hashlib, hmac as _hmac, json as _json
        from core.models import OnlinePayment
        order = self.order(2000)
        self._start(order)
        payment = OnlinePayment.objects.get(order=order)
        sig = _hmac.new(b'sk_test', f'2000|{payment.reference}|pk_test'.encode(), hashlib.sha256).hexdigest()
        with patch('core.paytech.urllib.request.urlopen') as urlopen:
            urlopen.return_value = BytesIO(_json.dumps({'success': 1, 'status': 'canceled'}).encode())
            r = self.client.post('/api/payments/paytech/ipn/', {
                'type_event': 'sale_complete', 'ref_command': payment.reference, 'item_price': '2000',
                'hmac_compute': sig})
        self.assertEqual(r.data['result'], 'refusé par PayTech')
        order.refresh_from_db()
        self.assertEqual(order.payment_status, Order.PaymentStatus.PENDING)

    def test_driver_can_open_payment_link_only_for_own_mission(self):
        mine, other = self.order(2000, driver=self.d1), self.order(2000, driver=self.d2)
        self.client.force_authenticate(self.d1)
        with patch('core.paytech.urllib.request.urlopen') as urlopen:
            urlopen.return_value = self._paytech_response(
                {'success': 1, 'token': 't', 'redirect_url': 'https://paytech.sn/payment/checkout/t'})
            ok = self.client.post(f'/api/orders/{mine.id}/payment-link/', {'method': 'orange_money'}, format='json')
            ko = self.client.post(f'/api/orders/{other.id}/payment-link/', {'method': 'wave'}, format='json')
        self.assertEqual(ok.status_code, 200, ok.data)
        self.assertEqual(ko.status_code, 404)

    def test_public_order_records_payment_choice(self):
        r = self.client.post('/api/public/orders/', {
            'pickup_name': 'Boutique', 'pickup_phone': '771234567', 'pickup_address': 'Médina',
            'pickup_latitude': 14.68, 'pickup_longitude': -17.45,
            'customer_name': 'Awa', 'customer_phone': '770000001', 'customer_address': 'Plateau',
            'dropoff_latitude': 14.67, 'dropoff_longitude': -17.44, 'delivery_zone': self.zone.pk,
            'payment_choice': 'online'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(Order.objects.get(pk=r.data['id']).payment_choice, 'online')


class DriverEarningsTests(BaseCase):
    def _deliver(self, amount=2000, driver=None):
        from django.core.files.uploadedfile import SimpleUploadedFile
        order = self.order(amount, driver=driver or self.d1)
        services.add_delivery_event(order, Order.DeliveryStatus.DELIVERED, driver or self.d1,
                                    proof=SimpleUploadedFile('p.jpg', b'x', content_type='image/jpeg'))
        return order

    def test_rule_applies_to_delivery_and_recomputes_unpaid(self):
        from core.models import DriverEarning
        self.client.force_authenticate(self.admin)
        r = self.client.put('/api/pay-settings/', {'mode': 'percent', 'value': 70}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        order = self._deliver(2000)
        self.assertEqual(DriverEarning.objects.get(order=order).amount, 1400)
        r = self.client.put('/api/pay-settings/', {'mode': 'fixed', 'value': 1000}, format='json')
        self.assertEqual(r.data['recomputed'], 1)
        self.assertEqual(DriverEarning.objects.get(order=order).amount, 1000)
        self.assertEqual(self.client.put('/api/pay-settings/', {'mode': 'percent', 'value': 150},
                                         format='json').status_code, 400)

    def test_payout_settles_balance_and_freezes_amounts(self):
        from core.models import DriverEarning
        self.client.force_authenticate(self.admin)
        self.client.put('/api/pay-settings/', {'mode': 'fixed', 'value': 1500}, format='json')
        self._deliver(); self._deliver(); self._deliver(driver=self.d2)
        rows = {r['driver']: r for r in self.client.get('/api/earnings/').data['drivers']}
        self.assertEqual((rows[self.d1.pk]['unpaid_total'], rows[self.d1.pk]['unpaid_count']), (3000, 2))
        r = self.client.post('/api/earnings/payouts/', {'driver': self.d1.pk, 'method': 'wave'}, format='json')
        self.assertEqual((r.status_code, r.data['amount']), (201, 3000))
        again = self.client.post('/api/earnings/payouts/', {'driver': self.d1.pk}, format='json')
        self.assertEqual(again.status_code, 400)
        self.client.put('/api/pay-settings/', {'mode': 'fixed', 'value': 9999}, format='json')
        self.assertEqual(sorted(DriverEarning.objects.filter(driver=self.d1).values_list('amount', flat=True)),
                         [1500, 1500])  # déjà payés : figés
        self.client.force_authenticate(self.d2)
        mine = self.client.get('/api/driver/earnings/').data
        self.assertEqual(mine['balance'], 9999)
        self.assertEqual(self.client.get('/api/earnings/').status_code, 403)

    def test_stats_period_totals(self):
        self.client.force_authenticate(self.admin)
        self.client.put('/api/pay-settings/', {'mode': 'fixed', 'value': 500}, format='json')
        paid = self._deliver(2000)
        paid.payment_status = Order.PaymentStatus.CONFIRMED
        paid.delivery_zone = self.zone
        paid.save()
        self._deliver(3000)
        failed = self.order(2000, driver=self.d2)
        failed.delivery_status = Order.DeliveryStatus.FAILED
        failed.save()
        r = self.client.get('/api/stats/')
        self.assertEqual(r.status_code, 200)
        t = r.data['totals']
        self.assertEqual((t['orders'], t['delivered'], t['failed'], t['revenue'], t['unpaid_delivered']),
                         (3, 2, 1, 2000, 3000))
        self.assertEqual((t['success_rate'], t['driver_earnings'], t['margin']), (67, 1000, 1000))
        self.assertEqual(len(r.data['series']), 30)
        self.assertEqual(r.data['drivers'][0]['delivered'], 2)
        self.assertEqual(self.client.get('/api/stats/?start=2024-01-01&end=2025-12-31').data['granularity'], 'month')


class PushAlertTests(BaseCase):
    make_available = AutomaticDispatchTests.make_available
    SUB = {'endpoint': 'https://fcm.googleapis.com/fcm/send/abc', 'keys': {'p256dh': 'BPk', 'auth': 'au'}}

    def test_key_is_created_once_and_subscription_saved(self):
        self.client.force_authenticate(self.d1)
        k1 = self.client.get('/api/push/key/').data['public_key']
        k2 = self.client.get('/api/push/key/').data['public_key']
        self.assertEqual(k1, k2)
        self.assertEqual(len(k1), 87)  # point P-256 non compressé, base64url
        self.assertEqual(self.client.post('/api/push/subscribe/', self.SUB, format='json').status_code, 201)
        self.assertEqual(self.client.post('/api/push/subscribe/', self.SUB, format='json').status_code, 201)
        self.assertEqual(self.d1.push_subscriptions.count(), 1)
        bad = self.client.post('/api/push/subscribe/', {'endpoint': 'http://x', 'keys': {}}, format='json')
        self.assertEqual(bad.status_code, 400)

    @patch('pywebpush.webpush')
    def test_offer_sends_alert_to_chosen_driver_and_drops_dead_devices(self, webpush):
        import json as _json
        from pywebpush import WebPushException
        from core.models import PushSubscription
        from core import push
        push.subscribe(self.d2, self.SUB)
        push.subscribe(self.d1, {**self.SUB, 'endpoint': 'https://fcm.googleapis.com/fcm/send/other'})
        order = self.order(5000)
        order.pickup_latitude, order.pickup_longitude, order.pickup_address = 14.6928, -17.4467, 'Plateau'
        order.save()
        self.make_available(self.d1, 14.70, -17.45)
        self.make_available(self.d2, 14.6929, -17.4468)
        with self.captureOnCommitCallbacks(execute=True):
            process_dispatch()
        self.assertEqual(webpush.call_count, 1)
        sent = webpush.call_args
        self.assertEqual(sent.args[0]['endpoint'], self.SUB['endpoint'])
        self.assertIn('Nouvelle course', _json.loads(sent.kwargs['data'])['title'])

        class Gone:
            status_code = 410
        webpush.side_effect = WebPushException('gone', response=Gone())
        push._send([PushSubscription.objects.get(user=self.d2).pk], {'title': 't'})
        self.assertFalse(PushSubscription.objects.filter(user=self.d2).exists())


class DriverRatingTests(BaseCase):
    def _delivered(self):
        order = self.order(2000, driver=self.d1)
        order.delivery_status = Order.DeliveryStatus.DELIVERED
        order.save()
        return order

    def _rate(self, order, stars, comment='', phone=None):
        return self.client.post('/api/tracking/rate/', {'order_id': order.id, 'phone': phone or self.cust.phone,
                                                        'stars': stars, 'comment': comment}, format='json')

    def test_customer_rates_once_and_can_correct(self):
        order = self._delivered()
        self.assertEqual(self._rate(order, 4, 'Rapide').status_code, 201)
        self.assertEqual(self._rate(order, 5).status_code, 200)
        self.assertEqual(self.d1.ratings.get().stars, 5)
        t = self.client.post('/api/tracking/', {'order_id': order.id, 'phone': self.cust.phone}, format='json').data
        self.assertEqual((t['can_rate'], t['rating']['stars']), (True, 5))
        self.client.force_authenticate(self.admin)
        users = {u['id']: u for u in self.client.get('/api/users/').data}
        self.assertEqual((users[self.d1.pk]['rating_average'], users[self.d1.pk]['rating_count']), (5.0, 1))
        stats = self.client.get('/api/stats/').data
        self.assertEqual(stats['totals']['rating_average'], 5.0)
        self.assertEqual(stats['drivers'][0]['rating_average'], 5.0)

    def test_rules(self):
        order = self.order(2000, driver=self.d1)
        self.assertEqual(self._rate(order, 5).status_code, 400)  # pas encore livrée
        order = self._delivered()
        self.assertEqual(self._rate(order, 5, phone='779999999').status_code, 404)
        self.assertEqual(self._rate(order, 6).status_code, 400)
        self.assertEqual(self._rate(order, 0).status_code, 400)

    def test_low_rating_is_logged_and_alerts_admin(self):
        from core import push
        push.subscribe(self.admin, {'endpoint': 'https://fcm.googleapis.com/fcm/send/a', 'keys': {'p256dh': 'k', 'auth': 'a'}})
        order = self._delivered()
        with patch('pywebpush.webpush') as webpush, self.captureOnCommitCallbacks(execute=True):
            self._rate(order, 1, 'Livreur impoli')
        self.assertEqual(webpush.call_count, 1)
        self.assertTrue(AuditLog.objects.filter(action='driver.rated', object_id=str(order.pk)).exists())
        self.client.force_authenticate(self.d1)
        mine = self.client.get('/api/driver/earnings/').data['rating']
        self.assertEqual((mine['average'], mine['count'], mine['recent'][0]['comment']), (1.0, 1, 'Livreur impoli'))


class PdfDocumentsTests(BaseCase):
    def _paid_delivered(self, amount=2000, phone='771234567', name='Boutique Awa'):
        order = self.order(amount, driver=self.d1)
        order.pickup_name, order.pickup_phone, order.pickup_address = name, phone, 'Médina'
        order.delivery_zone = self.zone
        order.delivery_status = Order.DeliveryStatus.DELIVERED
        order.save()
        tx, _ = services.record_transaction(account=self.wave, reference=f'T{order.pk}', amount=amount,
                                            received_at=timezone.now())
        order.refresh_from_db()
        if order.payment_status != Order.PaymentStatus.CONFIRMED:
            services.manual_match(tx, order, self.admin, 'test')
            order.refresh_from_db()
        return order

    def test_customer_receipt_with_signed_link_only_when_paid(self):
        order = self._paid_delivered()
        t = self.client.post('/api/tracking/', {'order_id': order.id, 'phone': self.cust.phone}, format='json').data
        self.assertTrue(t['receipt_available'])
        r = self.client.get('/api/tracking/receipt/', {'token': t['live_token']})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r['Content-Type'], 'application/pdf')
        self.assertTrue(r.content.startswith(b'%PDF'))
        self.assertIn('REC-', r['Content-Disposition'])
        self.assertEqual(self.client.get('/api/tracking/receipt/', {'token': 'faux'}).status_code, 403)
        unpaid = self.order(2000)
        t2 = self.client.post('/api/tracking/', {'order_id': unpaid.id, 'phone': self.cust.phone}, format='json').data
        self.assertEqual(self.client.get('/api/tracking/receipt/', {'token': t2['live_token']}).status_code, 404)

    def test_admin_statement_numbering_is_stable(self):
        self._paid_delivered(2000)
        self._paid_delivered(3000, phone='77 123 45 67')
        self._paid_delivered(1500, phone='780000000', name='Autre boutique')
        self.client.force_authenticate(self.admin)
        month = timezone.localdate().strftime('%Y-%m')
        senders = self.client.get('/api/statements/', {'month': month}).data['senders']
        self.assertEqual([(s['sender_phone'], s['count'], s['total']) for s in senders],
                         [('771234567', 2, 5000), ('780000000', 1, 1500)])
        first = self.client.get('/api/statements/pdf/', {'month': month, 'phone': '771234567'})
        again = self.client.get('/api/statements/pdf/', {'month': month, 'phone': '771234567'})
        other = self.client.get('/api/statements/pdf/', {'month': month, 'phone': '780000000'})
        self.assertEqual(first['Content-Disposition'], again['Content-Disposition'])
        self.assertIn('-001.pdf', first['Content-Disposition'])
        self.assertIn('-002.pdf', other['Content-Disposition'])
        self.assertEqual(self.client.get('/api/statements/pdf/', {'month': month, 'phone': '700000000'}).status_code, 404)
        r = self.client.put('/api/company/', {'name': 'Nio Far Logistic', 'ninea': '123456789', 'address': 'Dakar',
                                              'phone': '', 'email': '', 'rccm': '', 'legal_mention': 'TVA non applicable'},
                            format='json')
        self.assertEqual((r.status_code, r.data['ninea']), (200, '123456789'))
        self.client.force_authenticate(self.d1)
        self.assertEqual(self.client.get('/api/statements/').status_code, 403)


class TourTests(BaseCase):
    SHOP = (14.6928, -17.4467)

    def make_available(self, driver, lat, lon):
        driver.is_available, driver.latitude, driver.longitude = True, lat, lon
        driver.location_updated_at = timezone.now()
        driver.save()

    def mission(self, drop, pickup=None, driver=None, status=Order.DeliveryStatus.ASSIGNED):
        o = self.order(2000, driver=driver)
        o.pickup_latitude, o.pickup_longitude = pickup or self.SHOP
        o.pickup_name, o.pickup_address = 'Boutique', 'Plateau'
        o.dropoff_latitude, o.dropoff_longitude = drop
        if driver:
            o.delivery_status = status
        o.save()
        return o

    def test_plan_visits_pickup_first_then_shortest_order(self):
        from core import tour
        far = self.mission((14.76, -17.39), driver=self.d1)      # ~10 km
        near = self.mission((14.70, -17.44), driver=self.d1)     # ~1 km
        mid = self.mission((14.73, -17.42), driver=self.d1)      # ~5 km
        result = tour.plan([far, near, mid], start=self.SHOP)
        kinds = [s['kind'] for s in result['stops']]
        self.assertEqual(kinds, ['pickup', 'dropoff', 'dropoff', 'dropoff'])
        self.assertEqual(sorted(result['stops'][0]['orders']), sorted([far.pk, near.pk, mid.pk]))
        self.assertEqual([s['orders'][0] for s in result['stops'][1:]], [near.pk, mid.pk, far.pk])
        self.assertIn('waypoints=', result['maps_url'])
        self.assertGreater(result['total_km'], 5)

    def test_driver_at_shop_can_add_parcels_from_same_place_only(self):
        self.make_available(self.d1, *self.SHOP)
        self.mission((14.70, -17.44), driver=self.d1)
        same = self.mission((14.73, -17.42))
        elsewhere = self.mission((14.73, -17.42), pickup=(14.75, -17.40))
        self.client.force_authenticate(self.d1)
        pool = self.client.get('/api/driver/open-orders/').data
        self.assertTrue(pool['tour'])
        self.assertEqual([o['id'] for o in pool['orders']], [same.pk])
        self.assertEqual(self.client.post(f'/api/driver/open-orders/{elsewhere.pk}/take/').status_code, 409)
        self.assertEqual(self.client.post(f'/api/driver/open-orders/{same.pk}/take/').status_code, 200)

    def test_no_more_parcels_once_on_the_way(self):
        self.make_available(self.d1, *self.SHOP)
        self.mission((14.70, -17.44), driver=self.d1, status=Order.DeliveryStatus.ON_THE_WAY)
        same = self.mission((14.73, -17.42))
        self.client.force_authenticate(self.d1)
        self.assertEqual(self.client.post(f'/api/driver/open-orders/{same.pk}/take/').status_code, 409)

    def test_dispatch_prefers_driver_already_at_the_shop(self):
        self.make_available(self.d1, 14.6930, -17.4469)   # en tournée sur place
        self.mission((14.70, -17.44), driver=self.d1)
        self.make_available(self.d2, 14.6928, -17.4467)   # libre, encore plus près
        new = self.mission((14.73, -17.42))
        process_dispatch()
        self.assertEqual(DeliveryOffer.objects.get(order=new).driver, self.d1)

    def test_tour_endpoint_and_bulk_pickup(self):
        self.make_available(self.d1, *self.SHOP)
        a = self.mission((14.70, -17.44), driver=self.d1)
        b = self.mission((14.73, -17.42), driver=self.d1)
        other = self.mission((14.73, -17.42), driver=self.d2)
        self.client.force_authenticate(self.d1)
        t = self.client.get('/api/driver/tour/').data
        self.assertEqual((t['count'], t['stops'][0]['kind'], len(t['stops'])), (2, 'pickup', 3))
        r = self.client.post('/api/driver/tour/picked-up/', {'orders': [a.pk, b.pk, other.pk]}, format='json')
        self.assertEqual(sorted(r.data['updated']), sorted([a.pk, b.pk]))
        a.refresh_from_db(); other.refresh_from_db()
        self.assertEqual((a.delivery_status, other.delivery_status), ('picked_up', 'assigned'))
        t = self.client.get('/api/driver/tour/').data
        self.assertEqual([s['kind'] for s in t['stops']], ['dropoff', 'dropoff'])


class GeminiThinkingTests(BaseCase):
    def test_thinking_is_minimised_per_model_family(self):
        from core.gemini import thinking_config
        self.assertEqual(thinking_config('gemini-2.5-flash'), {'thinkingBudget': 0})
        self.assertEqual(thinking_config('gemini-2.5-pro'), {'thinkingBudget': 128})
        self.assertEqual(thinking_config('gemini-3-flash'), {'thinkingLevel': 'low'})
        self.assertIsNone(thinking_config('gemini-2.0-flash'))

    @override_settings(GEMINI_API_KEY='k', GEMINI_MODEL='gemini-2.5-flash')
    def test_request_carries_thinking_config_and_retries_without_if_refused(self):
        import json as _json
        from urllib.error import HTTPError
        from django.core.cache import cache
        from core import gemini
        cache.clear()
        ok = BytesIO(_json.dumps({'candidates': [{'content': {'parts': [{'text': '{"a": 1}'}]}}]}).encode())
        refused = HTTPError('u', 400, 'bad', {}, BytesIO(b'{"error": {"message": "Thinking budget is not supported"}}'))
        with patch('core.gemini.urllib.request.urlopen', side_effect=[refused, ok]) as urlopen:
            self.assertEqual(gemini.generate_json({'generationConfig': {'temperature': 0}}), {'a': 1})
        first = _json.loads(urlopen.call_args_list[0].args[0].data)
        second = _json.loads(urlopen.call_args_list[1].args[0].data)
        self.assertEqual(first['generationConfig']['thinkingConfig'], {'thinkingBudget': 0})
        self.assertNotIn('thinkingConfig', second['generationConfig'])

    @override_settings(GEMINI_API_KEY='k')
    def test_timeout_message_is_explicit(self):
        from core.gemini import GeminiError
        with patch('core.gemini.generate_json', side_effect=GeminiError('timed out')):
            self.client.force_authenticate(self.admin)
            r = self.client.post('/api/assistant/chat/', {'message': 'Bonjour', 'consent': True}, format='json')
        self.assertEqual((r.status_code, r.data['reason']), (503, 'TIMEOUT'))
        self.assertIn('trop de temps', r.data['detail'])

    @override_settings(GEMINI_API_KEY='k')
    def test_client_gets_faq_answer_when_gemini_is_down(self):
        from core.gemini import GeminiError
        from core.models import CompanyInfo
        DeliveryZone.objects.create(name='Pikine', fee=2500)
        CompanyInfo.objects.update_or_create(pk=1, defaults={'phone': '77 000 00 00'})
        with patch('core.gemini.generate_json', side_effect=GeminiError('timed out')):
            r = self.client.post('/api/assistant/chat/', {'message': 'Quel est le prix pour Pikine ?', 'consent': True},
                                 format='json')
            s = self.client.post('/api/assistant/chat/', {'message': 'Où est mon colis ?', 'consent': True},
                                 format='json')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data['fallback'])
        self.assertIn('Pikine : 2 500 F', r.data['reply'])
        self.assertIn('77 000 00 00', r.data['reply'])
        self.assertIn('Suivre un colis', s.data['reply'])


class GeminiOverloadFallbackTests(APITestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()

    @override_settings(GEMINI_API_KEY='k', GEMINI_MODEL='gemini-2.5-flash')
    def test_overloaded_model_falls_back_to_next_and_is_remembered(self):
        import io, json, urllib.error
        from core import gemini
        calls = []

        def fake_urlopen(request, timeout=None):
            calls.append(request.full_url)
            if 'gemini-2.5-flash:generateContent' in request.full_url:
                raise urllib.error.HTTPError(request.full_url, 503, 'Unavailable', {},
                                             io.BytesIO(b'{"error":{"message":"The model is overloaded."}}'))
            if 'pageSize' in request.full_url:
                body = {'models': [{'name': f'models/{n}', 'supportedGenerationMethods': ['generateContent']}
                                   for n in ('gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro')]}
            else:
                body = {'candidates': [{'content': {'parts': [{'text': '{"ok": 1}'}]}}]}
            return io.BytesIO(json.dumps(body).encode())

        with patch('core.gemini.urllib.request.urlopen', fake_urlopen):
            self.assertEqual(gemini.generate_json({'contents': []}), {'ok': 1})
            self.assertEqual(gemini.generate_json({'contents': []}), {'ok': 1})
        generate = [u for u in calls if 'generateContent' in u]
        self.assertTrue(generate[1].endswith('gemini-2.5-flash-lite:generateContent'))
        self.assertTrue(generate[2].endswith('gemini-2.5-flash-lite:generateContent'))  # gardé en cache
        self.assertEqual(len(generate), 3)

    @override_settings(GEMINI_API_KEY='k', GEMINI_MODEL='gemini-2.5-flash')
    def test_refused_key_does_not_try_other_models(self):
        import io, urllib.error
        from core import gemini
        err = urllib.error.HTTPError('u', 403, 'Forbidden', {}, io.BytesIO(b'{"error":{"message":"denied"}}'))
        with patch('core.gemini.urllib.request.urlopen', side_effect=err) as urlopen:
            with self.assertRaises(gemini.GeminiError):
                gemini.generate_json({'contents': []})
        self.assertEqual(urlopen.call_count, 1)


class AssistantSchemaTests(BaseCase):
    def test_no_free_form_object_in_schemas(self):
        from core.assistant import CLIENT_SCHEMA, RESPONSE_SCHEMA

        def walk(node):
            if node.get('type') == 'OBJECT':
                self.assertTrue(node.get('properties'), node)
                for child in node['properties'].values():
                    walk(child)
        walk(RESPONSE_SCHEMA)
        walk(CLIENT_SCHEMA)

    @override_settings(GEMINI_API_KEY='k')
    def test_client_gets_minimal_schema_and_admin_nulls_are_dropped(self):
        from core import assistant
        with patch('core.gemini.generate_json', return_value={'reply': 'Bonjour'}) as gen:
            self.assertEqual(assistant.answer(role='client', message='x', context={})['reply'], 'Bonjour')
        self.assertEqual(gen.call_args.args[0]['generationConfig']['responseSchema'], assistant.CLIENT_SCHEMA)
        out = {'reply': 'ok', 'action': {'type': 'match_payment', 'data': {'order_id': 3, 'transaction_id': None,
                                                                          'reason': ''}}}
        with patch('core.gemini.generate_json', return_value=out):
            self.assertEqual(assistant.answer(role='admin', message='x', context={})['action']['data'], {'order_id': 3})


class PublicCompanyTests(APITestCase):
    def test_public_company_info_without_login(self):
        from .models import CompanyInfo
        CompanyInfo.objects.update_or_create(pk=1, defaults={'name': 'Nio Far Logistic', 'phone': '77 000 00 00', 'ninea': '123'})
        r = self.client.get('/api/public/company/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['phone'], '77 000 00 00')
        self.assertEqual(set(r.data), {'name', 'address', 'phone', 'email', 'ninea', 'rccm'})
