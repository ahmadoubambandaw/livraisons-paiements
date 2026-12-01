from django.utils import timezone
from rest_framework.test import APITestCase

from .models import AuditLog, Customer, MerchantAccount, Order, Transaction, User


class BaseCase(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user('admin', password='x', role='admin')
        self.d1 = User.objects.create_user('d1', password='x', role='driver')
        self.d2 = User.objects.create_user('d2', password='x', role='driver')
        self.cust = Customer.objects.create(name='Awa', phone='770000000', address='Dakar')
        self.wave = MerchantAccount.objects.create(provider='wave', label='Wave principal')

    def order(self, amount, driver=None):
        return Order.objects.create(customer=self.cust, items_description='colis',
                                    amount=amount, driver=driver, created_by=self.admin)

    def payload(self, ref, amount, **kw):
        return {'merchant_account': self.wave.pk, 'provider_reference': ref, 'amount': amount,
                'received_at': timezone.now().isoformat(), **kw}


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
        self.assertEqual(self.client.post('/api/transactions/import/', self.payload('X', 3000),
                                          format='json').status_code, 403)
        self.assertEqual(self.client.post('/api/orders/', {}, format='json').status_code, 403)
        self.assertEqual(self.client.patch(f'/api/orders/{o.pk}/', {'amount': 1}, format='json').status_code, 403)

    def test_driver_updates_delivery_and_reports_claim_only(self):
        o = self.order(3000, self.d1)
        self.client.force_authenticate(self.d1)
        r = self.client.post(f'/api/orders/{o.pk}/delivery-status/', {'status': 'delivered'}, format='json')
        self.assertEqual(r.status_code, 200)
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
    def test_admin_uploads_document_and_missing_list_shrinks(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post('/api/driver-documents/', {'driver': self.d1.pk, 'kind': 'cni', 'number': '1 751 1990 01234', 'file': _image()}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        u = self.client.get(f'/api/users/{self.d1.pk}/').data
        self.assertEqual(len(u['documents']), 1)
        self.assertNotIn('cni', u['missing_documents'])
        self.assertIn('permis', u['missing_documents'])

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
