from rest_framework import serializers

from .models import (AuditLog, Customer, DeliveryEvent, DriverDocument, MerchantAccount, Order,
                     PaymentMatch, Transaction, User)


MAX_DOC_SIZE = 8 * 1024 * 1024


class DriverDocumentSerializer(serializers.ModelSerializer):
    kind_label = serializers.CharField(source='get_kind_display', read_only=True)

    class Meta:
        model = DriverDocument
        fields = ['id', 'driver', 'kind', 'kind_label', 'number', 'expires_on', 'file', 'created_at']
        read_only_fields = ['created_at']

    def validate_file(self, f):
        if f.size > MAX_DOC_SIZE:
            raise serializers.ValidationError('Image trop lourde (8 Mo maximum).')
        return f

    def validate_driver(self, u):
        if u.role != User.Role.DRIVER:
            raise serializers.ValidationError("Les pièces ne concernent que les livreurs.")
        return u


class UserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False)
    documents = DriverDocumentSerializer(many=True, read_only=True)
    missing_documents = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'username', 'first_name', 'last_name', 'phone', 'matricule', 'role', 'is_active',
                  'password', 'documents', 'missing_documents']

    def get_missing_documents(self, u):
        if u.role != User.Role.DRIVER:
            return []
        have = {d.kind for d in u.documents.all()}
        return [k for k in DriverDocument.REQUIRED if k not in have]

    def validate_matricule(self, v):
        v = v.strip().upper()
        if v and User.objects.filter(matricule=v).exclude(pk=getattr(self.instance, 'pk', None)).exists():
            raise serializers.ValidationError('Ce numéro de matricule est déjà attribué à un autre livreur.')
        return v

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
