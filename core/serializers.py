from rest_framework import serializers

from .models import (AuditLog, Customer, DeliveryEvent, MerchantAccount, Order,
                     PaymentMatch, Transaction, User)


class UserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False)

    class Meta:
        model = User
        fields = ['id', 'username', 'first_name', 'last_name', 'phone', 'role', 'is_active', 'password']

    def create(self, data):
        pwd = data.pop('password', None)
        user = User(**data)
        user.set_password(pwd) if pwd else user.set_unusable_password()
        user.save()
        return user

    def update(self, inst, data):
        pwd = data.pop('password', None)
        for k, v in data.items():
            setattr(inst, k, v)
        if pwd:
            inst.set_password(pwd)
        inst.save()
        return inst


class CustomerSerializer(serializers.ModelSerializer):
    class Meta:
        model = Customer
        fields = '__all__'


class MerchantAccountAdminSerializer(serializers.ModelSerializer):
    class Meta:
        model = MerchantAccount
        fields = '__all__'


class MerchantAccountPublicSerializer(serializers.ModelSerializer):
    """Ce que voit le livreur : juste de quoi présenter le QR fixe."""
    class Meta:
        model = MerchantAccount
        fields = ['id', 'provider', 'label', 'qr_image']


class DeliveryEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = DeliveryEvent
        fields = ['id', 'status', 'note', 'proof', 'author', 'created_at']


class OrderSerializer(serializers.ModelSerializer):
    customer_detail = CustomerSerializer(source='customer', read_only=True)
    events = DeliveryEventSerializer(many=True, read_only=True)

    class Meta:
        model = Order
        fields = '__all__'
        read_only_fields = ['payment_status', 'delivery_status', 'created_by',
                            'created_at', 'updated_at']


class DriverOrderSerializer(serializers.ModelSerializer):
    """Vue livreur : coordonnées utiles, adresse, montant attendu, statut de paiement. Lecture seule."""
    customer_name = serializers.CharField(source='customer.name', read_only=True)
    customer_phone = serializers.CharField(source='customer.phone', read_only=True)
    customer_address = serializers.CharField(source='customer.address', read_only=True)

    class Meta:
        model = Order
        fields = ['id', 'customer_name', 'customer_phone', 'customer_address', 'items_description',
                  'amount', 'payment_status', 'delivery_status']
        read_only_fields = fields


class DeliveryStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=Order.DeliveryStatus.choices)
    note = serializers.CharField(required=False, allow_blank=True)
    proof = serializers.ImageField(required=False)


class PaymentClaimSerializer(serializers.Serializer):
    note = serializers.CharField(required=False, allow_blank=True)


class PaymentMatchSerializer(serializers.ModelSerializer):
    class Meta:
        model = PaymentMatch
        fields = '__all__'


class TransactionSerializer(serializers.ModelSerializer):
    match = PaymentMatchSerializer(read_only=True)

    class Meta:
        model = Transaction
        fields = '__all__'
        read_only_fields = ['status', 'raw_payload', 'created_at']


class TransactionImportSerializer(serializers.Serializer):
    merchant_account = serializers.PrimaryKeyRelatedField(queryset=MerchantAccount.objects.filter(is_active=True))
    provider_reference = serializers.CharField(max_length=100)
    amount = serializers.DecimalField(max_digits=12, decimal_places=0, min_value=1)
    fees = serializers.DecimalField(max_digits=12, decimal_places=0, default=0, min_value=0)
    received_at = serializers.DateTimeField()
    payer_phone = serializers.CharField(required=False, allow_blank=True, default='')
    provider_status = serializers.ChoiceField(choices=['success', 'pending', 'failed'], default='success')


class ManualMatchSerializer(serializers.Serializer):
    order = serializers.PrimaryKeyRelatedField(queryset=Order.objects.all())
    reason = serializers.CharField()


class AuditLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = AuditLog
        fields = '__all__'
