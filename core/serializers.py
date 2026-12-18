from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from . import dispatch, services
from .models import (AuditLog, Customer, CustomerFeedback, CustomerNotification, DeliveryEvent,
                     DeliveryZone, DriverDocument, MerchantAccount, Order, PaymentMatch,
                     PickupLocation, Transaction, User)


MAX_DOC_SIZE = 8 * 1024 * 1024


class DriverDocumentSerializer(serializers.ModelSerializer):
    kind_label = serializers.CharField(source='get_kind_display', read_only=True)

    class Meta:
        model = DriverDocument
        fields = ['id', 'driver', 'kind', 'kind_label', 'number', 'expires_on',
                  'file', 'back_file', 'created_at']
        read_only_fields = ['created_at']

    def validate_file(self, f):
        if f.size > MAX_DOC_SIZE:
            raise serializers.ValidationError('Image trop lourde (8 Mo maximum).')
        return f

    def validate_back_file(self, f):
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
        fields = ['id', 'username', 'first_name', 'last_name', 'phone', 'matricule', 'zone', 'role', 'is_active',
                  'is_available', 'password', 'documents', 'missing_documents', 'rating_average', 'rating_count']

    rating_average = serializers.SerializerMethodField()
    rating_count = serializers.SerializerMethodField()

    def _ratings(self, u):
        from django.db.models import Avg, Count
        if not hasattr(u, '_rating_stats'):
            u._rating_stats = u.ratings.aggregate(avg=Avg('stars'), n=Count('id'))
        return u._rating_stats

    def get_rating_average(self, u):
        avg = self._ratings(u)['avg']
        return round(avg, 1) if avg is not None else None

    def get_rating_count(self, u):
        return self._ratings(u)['n']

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


class PublicTrackingSerializer(serializers.Serializer):
    order_id = serializers.IntegerField(min_value=1)
    phone = serializers.CharField(max_length=30)


class PublicTrackingLiveSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=2000)


class PublicOrderCancelSerializer(serializers.Serializer):
    order_id = serializers.IntegerField(min_value=1)
    phone = serializers.CharField(max_length=30)
    reason = serializers.CharField(max_length=500, trim_whitespace=True)


class PublicFeedbackSerializer(serializers.Serializer):
    order_id = serializers.IntegerField(min_value=1)
    phone = serializers.CharField(max_length=30)
    category = serializers.ChoiceField(choices=CustomerFeedback.Category.choices)
    message = serializers.CharField(max_length=1000, required=False, allow_blank=True, trim_whitespace=True)


class PublicOrderSerializer(serializers.Serializer):
    pickup_name = serializers.CharField(max_length=150, trim_whitespace=True)
    pickup_phone = serializers.CharField(max_length=30, trim_whitespace=True)
    pickup_address = serializers.CharField(max_length=1000, trim_whitespace=True)
    pickup_latitude = serializers.FloatField(min_value=-90, max_value=90)
    pickup_longitude = serializers.FloatField(min_value=-180, max_value=180)
    customer_name = serializers.CharField(max_length=150, trim_whitespace=True)
    customer_phone = serializers.CharField(max_length=30, trim_whitespace=True)
    customer_address = serializers.CharField(max_length=1000, trim_whitespace=True)
    dropoff_latitude = serializers.FloatField(min_value=-90, max_value=90)
    dropoff_longitude = serializers.FloatField(min_value=-180, max_value=180)
    items_description = serializers.CharField(max_length=1000, trim_whitespace=True, required=False, allow_blank=True)
    items_photo = serializers.ImageField(required=False)
    delivery_zone = serializers.PrimaryKeyRelatedField(
        queryset=DeliveryZone.objects.filter(is_active=True), required=False, allow_null=True
    )
    payment_choice = serializers.ChoiceField(choices=Order.PaymentChoice.choices, required=False,
                                             default=Order.PaymentChoice.ON_DELIVERY)

    def validate_items_photo(self, image):
        if image.size > MAX_DOC_SIZE:
            raise serializers.ValidationError('Image trop lourde (8 Mo maximum).')
        return image

    def validate(self, data):
        for field in ('pickup_phone', 'customer_phone'):
            digits = ''.join(ch for ch in data[field] if ch.isdigit())
            if not 7 <= len(digits) <= 15:
                raise serializers.ValidationError({field: 'Saisissez un numéro de téléphone valide.'})
        data['delivery_zone'] = resolve_delivery_zone(
            data.get('delivery_zone'), data['dropoff_latitude'], data['dropoff_longitude'])
        return data


class PickupLocationSerializer(serializers.ModelSerializer):
    phone = serializers.CharField(max_length=30, required=False, allow_blank=True)
    latitude = serializers.FloatField(min_value=-90, max_value=90)
    longitude = serializers.FloatField(min_value=-180, max_value=180)

    class Meta:
        model = PickupLocation
        fields = ['id', 'name', 'phone', 'address', 'latitude', 'longitude', 'updated_at']
        read_only_fields = ['id', 'updated_at']

    def validate_phone(self, value):
        digits = ''.join(ch for ch in value if ch.isdigit())
        if value.strip() and not 7 <= len(digits) <= 15:
            raise serializers.ValidationError('Saisissez un numéro de téléphone valide.')
        return value


def resolve_delivery_zone(chosen, latitude, longitude):
    """La zone (donc le tarif) suit le point de livraison sur la carte.

    - le point est dans le cercle d'une zone : cette zone s'applique, quel que soit le choix envoyé ;
    - sinon, une zone sans cercle choisie à la main est acceptée ;
    - sinon, l'adresse est hors des zones desservies.
    """
    detected = dispatch.zone_for_point(latitude, longitude)
    if detected:
        return detected
    if chosen and chosen.radius_km is None:
        return chosen
    if chosen or DeliveryZone.objects.filter(is_active=True, radius_km__isnull=False).exists():
        raise serializers.ValidationError(
            {'delivery_zone': 'Ce point de livraison est en dehors de nos zones desservies.'})
    raise serializers.ValidationError({'delivery_zone': 'Choisissez une zone de livraison.'})


class DeliveryZoneSerializer(serializers.ModelSerializer):
    fee = serializers.IntegerField(min_value=2000)
    center_latitude = serializers.FloatField(min_value=-90, max_value=90, required=False, allow_null=True)
    center_longitude = serializers.FloatField(min_value=-180, max_value=180, required=False, allow_null=True)
    radius_km = serializers.FloatField(min_value=0.1, max_value=100, required=False, allow_null=True)

    class Meta:
        model = DeliveryZone
        fields = ['id', 'name', 'fee', 'is_active', 'center_latitude', 'center_longitude', 'radius_km']

    def validate(self, data):
        keys = ('center_latitude', 'center_longitude', 'radius_km')
        merged = {k: data.get(k, getattr(self.instance, k, None)) for k in keys}
        filled = [merged[k] is not None for k in keys]
        if any(filled) and not all(filled):
            raise serializers.ValidationError(
                {'radius_km': 'Placez le centre de la zone sur la carte et indiquez son rayon, ou laissez les deux vides.'})
        return data

    def validate_name(self, value):
        value = value.strip()
        if DeliveryZone.objects.filter(name__iexact=value).exclude(
                pk=getattr(self.instance, 'pk', None)).exists():
            raise serializers.ValidationError('Cette zone existe déjà.')
        return value


class DriverAvailabilitySerializer(serializers.Serializer):
    available = serializers.BooleanField()
    latitude = serializers.FloatField(min_value=-90, max_value=90, required=False)
    longitude = serializers.FloatField(min_value=-180, max_value=180, required=False)

    def validate(self, data):
        if data['available'] and ('latitude' not in data or 'longitude' not in data):
            raise serializers.ValidationError('La position GPS est nécessaire pour recevoir des propositions.')
        return data


class DriverOfferResponseSerializer(serializers.Serializer):
    accepted = serializers.BooleanField()


class AssistantChatSerializer(serializers.Serializer):
    message = serializers.CharField(max_length=1200, trim_whitespace=True)
    consent = serializers.BooleanField()
    order_id = serializers.IntegerField(min_value=1, required=False)
    phone = serializers.CharField(max_length=30, required=False, allow_blank=True)

    def validate(self, data):
        if not data['consent']:
            raise serializers.ValidationError({'consent': 'Votre accord est nécessaire pour contacter Gemini.'})
        if bool(data.get('order_id')) != bool(data.get('phone')):
            raise serializers.ValidationError('Le numéro de commande et le téléphone doivent être renseignés ensemble.')
        return data


class AssistantActionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=[
        'create_order', 'change_delivery_status', 'match_payment',
    ])
    data = serializers.JSONField()


class AssistantCreateOrderSerializer(serializers.Serializer):
    customer_name = serializers.CharField(max_length=150)
    phone = serializers.CharField(max_length=30)
    address = serializers.CharField()
    items_description = serializers.CharField(max_length=1000, required=False, allow_blank=True, trim_whitespace=True)
    delivery_zone = serializers.PrimaryKeyRelatedField(
        queryset=DeliveryZone.objects.filter(is_active=True)
    )
    pickup_name = serializers.CharField(max_length=150)
    pickup_phone = serializers.CharField(max_length=30)
    pickup_address = serializers.CharField(max_length=1000)
    pickup_latitude = serializers.FloatField(min_value=-90, max_value=90)
    pickup_longitude = serializers.FloatField(min_value=-180, max_value=180)

    def validate(self, data):
        for field in ('phone', 'pickup_phone'):
            digits = ''.join(ch for ch in data[field] if ch.isdigit())
            if not 7 <= len(digits) <= 15:
                raise serializers.ValidationError({field: 'Saisissez un numéro de téléphone valide.'})
        return data


class AssistantDeliveryStatusSerializer(serializers.Serializer):
    order_id = serializers.IntegerField(min_value=1)
    status = serializers.ChoiceField(choices=Order.DeliveryStatus.choices)
    note = serializers.CharField(required=False, allow_blank=True, max_length=500)

    def validate(self, data):
        if data['status'] == Order.DeliveryStatus.DELIVERED:
            raise serializers.ValidationError({
                'status': 'La remise doit être confirmée par le livreur avec une photo de preuve.'
            })
        return data


class AssistantMatchPaymentSerializer(serializers.Serializer):
    transaction_id = serializers.IntegerField(min_value=1)
    order_id = serializers.IntegerField(min_value=1)
    reason = serializers.CharField(min_length=3, max_length=1000)


class DocumentReadSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=['cni', 'permis', 'carte_grise', 'assurance'])
    file = serializers.ImageField()
    back_file = serializers.ImageField(required=False)

    def validate(self, data):
        for field in ('file', 'back_file'):
            if data.get(field) and data[field].size > MAX_DOC_SIZE:
                raise serializers.ValidationError({field: 'Image trop lourde (8 Mo maximum).'})
        return data


class AccountRegistrationSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=User.Role.choices)
    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150)
    username = serializers.CharField(max_length=150)
    phone = serializers.CharField(max_length=30)
    password = serializers.CharField(write_only=True, min_length=10)
    matricule = serializers.CharField(max_length=30, required=False, allow_blank=True)
    zone = serializers.CharField(max_length=120, required=False, allow_blank=True)
    photo = serializers.ImageField(required=False, write_only=True)
    cni = serializers.ImageField(required=False, write_only=True)
    cni_back = serializers.ImageField(required=False, write_only=True)
    cni_number = serializers.CharField(max_length=60, required=False, allow_blank=True)
    cni_expires_on = serializers.DateField(required=False, allow_null=True)
    permis = serializers.ImageField(required=False, write_only=True)
    permis_back = serializers.ImageField(required=False, write_only=True)
    permis_number = serializers.CharField(max_length=60, required=False, allow_blank=True)
    permis_expires_on = serializers.DateField(required=False, allow_null=True)
    carte_grise = serializers.ImageField(required=False, write_only=True)
    carte_grise_back = serializers.ImageField(required=False, write_only=True)
    carte_grise_number = serializers.CharField(max_length=60, required=False, allow_blank=True)
    assurance = serializers.ImageField(required=False, write_only=True)
    assurance_back = serializers.ImageField(required=False, write_only=True)
    assurance_number = serializers.CharField(max_length=60, required=False, allow_blank=True)
    assurance_expires_on = serializers.DateField(required=False, allow_null=True)

    def validate_username(self, value):
        value = value.strip()
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError('Cet identifiant est déjà utilisé.')
        return value

    def validate_matricule(self, value):
        value = value.strip().upper()
        if value and User.objects.filter(matricule__iexact=value).exists():
            raise serializers.ValidationError('Cette immatriculation est déjà utilisée.')
        return value

    def validate_password(self, value):
        validate_password(value)
        return value

    def validate(self, data):
        if data['role'] != User.Role.DRIVER:
            return data
        errors = {}
        for field in ('matricule', 'zone', 'photo', 'cni', 'cni_number', 'cni_expires_on',
                      'carte_grise', 'carte_grise_number', 'assurance', 'assurance_number',
                      'assurance_expires_on'):
            if not data.get(field):
                errors[field] = 'Ce champ est obligatoire pour un compte livreur.'
        permit_fields = ('permis', 'permis_back', 'permis_number', 'permis_expires_on')
        if any(data.get(field) for field in permit_fields):
            for field in ('permis', 'permis_number', 'permis_expires_on'):
                if not data.get(field):
                    errors[field] = 'Complétez le permis ou laissez tous ses champs vides.'
        for field in ('cni_expires_on', 'permis_expires_on', 'assurance_expires_on'):
            if data.get(field) and data[field] < timezone.localdate():
                errors[field] = 'La pièce doit être encore valide.'
        for field in ('photo', 'cni', 'cni_back', 'permis', 'permis_back',
                      'carte_grise', 'carte_grise_back', 'assurance', 'assurance_back'):
            if data.get(field) and data[field].size > MAX_DOC_SIZE:
                errors[field] = 'Image trop lourde (8 Mo maximum).'
        if errors:
            raise serializers.ValidationError(errors)
        return data

    @transaction.atomic
    def create(self, data):
        role = data.pop('role')
        password = data.pop('password')
        user_fields = {k: data.pop(k, '') for k in ('first_name', 'last_name', 'username', 'phone', 'matricule', 'zone')}
        user = User(**user_fields, role=role, is_active=False)
        user.set_password(password)
        user.save()
        if role == User.Role.DRIVER:
            permit_file = data.pop('permis', None)
            permit_number = data.pop('permis_number', '')
            permit_expires_on = data.pop('permis_expires_on', None)
            docs = [
                ('photo', '', None),
                ('cni', data.pop('cni_number'), data.pop('cni_expires_on')),
                ('carte_grise', data.pop('carte_grise_number'), None),
                ('assurance', data.pop('assurance_number'), data.pop('assurance_expires_on')),
            ]
            for kind, number, expires_on in docs:
                file = data.pop(kind)
                DriverDocument.objects.create(driver=user, kind=kind, number=number,
                                              expires_on=expires_on, file=file,
                                              back_file=data.pop(f'{kind}_back', None) or '')
            if permit_file:
                DriverDocument.objects.create(
                    driver=user,
                    kind='permis',
                    number=permit_number,
                    expires_on=permit_expires_on,
                    file=permit_file,
                    back_file=data.pop('permis_back', None) or '',
                )
        return user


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


class CustomerNotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomerNotification
        fields = ['id', 'event_type', 'event_status', 'message', 'status', 'provider_reference',
                  'error', 'attempts', 'created_at', 'sent_at']


class OrderSerializer(serializers.ModelSerializer):
    customer_detail = CustomerSerializer(source='customer', read_only=True)
    events = DeliveryEventSerializer(many=True, read_only=True)
    notifications = CustomerNotificationSerializer(many=True, read_only=True)
    feedbacks = serializers.SerializerMethodField()
    pickup_wait_minutes = serializers.SerializerMethodField()
    pickup_overdue = serializers.SerializerMethodField()
    products_amount = serializers.IntegerField(source='items_amount', read_only=True)
    delivery_zone = serializers.PrimaryKeyRelatedField(
        queryset=DeliveryZone.objects.filter(is_active=True), write_only=True, required=False
    )
    delivery_zone_id = serializers.IntegerField(read_only=True)
    delivery_zone_name = serializers.CharField(source='delivery_zone.name', read_only=True, default='')
    amount = serializers.IntegerField(read_only=True)
    delivery_fee = serializers.IntegerField(read_only=True)
    rating = serializers.SerializerMethodField()

    def get_rating(self, order):
        r = getattr(order, 'rating', None)
        return {'stars': r.stars, 'comment': r.comment, 'created_at': r.created_at} if r else None

    class Meta:
        model = Order
        fields = '__all__'
        read_only_fields = ['payment_status', 'delivery_status', 'created_by',
                            'created_at', 'updated_at', 'amount', 'delivery_fee',
                            'delivery_zone_id', 'items_amount']

    def get_fields(self):
        fields = super().get_fields()
        if self.instance:
            fields['delivery_zone'].read_only = True
        return fields

    def validate(self, data):
        if self.instance is None:
            if 'delivery_zone' not in data:
                raise serializers.ValidationError({'delivery_zone': 'Choisissez une zone de livraison.'})
        elif self.instance.driver_id and data.get('driver', self.instance.driver) is None:
            raise serializers.ValidationError({
                'driver': 'Utilisez l’action de libération avec un motif pour retirer un livreur.'
            })
        return data

    def validate_items_photo(self, image):
        if image.size > MAX_DOC_SIZE:
            raise serializers.ValidationError('Image trop lourde (8 Mo maximum).')
        return image

    def get_feedbacks(self, obj):
        return CustomerFeedbackSerializer(obj.feedbacks.all(), many=True).data

    def get_pickup_wait_minutes(self, obj):
        if obj.delivery_status != Order.DeliveryStatus.ASSIGNED:
            return None
        return dispatch.pickup_wait_minutes(obj)

    def get_pickup_overdue(self, obj):
        return dispatch.pickup_is_overdue(obj)

    def create(self, validated_data):
        delivery_zone = validated_data.pop('delivery_zone')
        return services.create_priced_order(
            delivery_zone=delivery_zone,
            **validated_data,
        )


class DriverOrderSerializer(serializers.ModelSerializer):
    """Vue livreur : coordonnées utiles, adresse, montant attendu, statut de paiement. Lecture seule."""
    customer_name = serializers.CharField(source='customer.name', read_only=True)
    customer_phone = serializers.CharField(source='customer.phone', read_only=True)
    customer_address = serializers.CharField(source='customer.address', read_only=True)

    class Meta:
        model = Order
        fields = ['id', 'customer_name', 'customer_phone', 'customer_address', 'items_description', 'items_photo',
                  'amount', 'payment_status', 'payment_choice', 'delivery_status', 'pickup_name', 'pickup_phone',
                  'pickup_address', 'pickup_latitude', 'pickup_longitude',
                  'dropoff_latitude', 'dropoff_longitude']
        read_only_fields = fields


class CustomerFeedbackSerializer(serializers.ModelSerializer):
    category_label = serializers.CharField(source='get_category_display', read_only=True)

    class Meta:
        model = CustomerFeedback
        fields = ['id', 'category', 'category_label', 'message', 'created_at']
        read_only_fields = fields


class DeliveryStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=Order.DeliveryStatus.choices)
    note = serializers.CharField(required=False, allow_blank=True)
    proof = serializers.ImageField(required=False)

    def validate_proof(self, image):
        if image.size > MAX_DOC_SIZE:
            raise serializers.ValidationError('Image trop lourde (8 Mo maximum).')
        return image

    def validate(self, data):
        if data['status'] == Order.DeliveryStatus.DELIVERED and not data.get('proof'):
            raise serializers.ValidationError({
                'proof': 'Une photo prise à l’adresse de livraison est obligatoire pour confirmer la remise.'
            })
        return data


class OrderReleaseSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500, trim_whitespace=True)


class CustomerNotificationRetrySerializer(serializers.Serializer):
    notification_id = serializers.IntegerField(min_value=1)


class PublicRatingSerializer(PublicTrackingSerializer):
    stars = serializers.IntegerField(min_value=1, max_value=5)
    comment = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')


class CompanyInfoSerializer(serializers.ModelSerializer):
    class Meta:
        from .models import CompanyInfo
        model = CompanyInfo
        fields = ['name', 'address', 'phone', 'email', 'ninea', 'rccm', 'legal_mention', 'updated_at']
        read_only_fields = ['updated_at']


class PaySettingsSerializer(serializers.Serializer):
    mode = serializers.ChoiceField(choices=[('percent', 'Pourcentage'), ('fixed', 'Montant fixe')])
    value = serializers.IntegerField(min_value=0, max_value=1_000_000)

    def validate(self, data):
        if data['mode'] == 'percent' and data['value'] > 100:
            raise serializers.ValidationError({'value': 'Un pourcentage ne peut pas dépasser 100.'})
        return data


class PayoutSerializer(serializers.Serializer):
    driver = serializers.PrimaryKeyRelatedField(queryset=User.objects.filter(role='driver'))
    method = serializers.ChoiceField(choices=[('wave', 'Wave'), ('orange_money', 'Orange Money'),
                                              ('especes', 'Espèces'), ('autre', 'Autre')], required=False,
                                     allow_blank=True, default='')
    note = serializers.CharField(max_length=300, required=False, allow_blank=True, default='')


class OnlinePaymentStartSerializer(serializers.Serializer):
    method = serializers.ChoiceField(choices=MerchantAccount.Provider.choices)


class PublicPaymentSerializer(PublicTrackingSerializer):
    method = serializers.ChoiceField(choices=MerchantAccount.Provider.choices)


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
