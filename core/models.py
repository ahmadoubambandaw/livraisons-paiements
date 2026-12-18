from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models import Q
from django.core.validators import MinValueValidator


class User(AbstractUser):
    class Role(models.TextChoices):
        ADMIN = 'admin', 'Administrateur'
        DRIVER = 'driver', 'Livreur'

    role = models.CharField(max_length=10, choices=Role.choices, default=Role.DRIVER)
    phone = models.CharField(max_length=30, blank=True)
    matricule = models.CharField(max_length=30, blank=True)  # plaque du véhicule du livreur
    zone = models.CharField(max_length=120, blank=True)  # secteur habituel de livraison
    is_available = models.BooleanField(default=False)
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    location_updated_at = models.DateTimeField(null=True, blank=True)

    def save(self, *args, **kwargs):
        if self.is_superuser:
            self.role = self.Role.ADMIN
        super().save(*args, **kwargs)

    @property
    def is_admin_role(self):
        return self.role == self.Role.ADMIN


class Customer(models.Model):
    name = models.CharField(max_length=150)
    phone = models.CharField(max_length=30)
    address = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class PickupLocation(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    name = models.CharField(max_length=150)
    phone = models.CharField(max_length=30, blank=True)
    address = models.TextField()
    latitude = models.FloatField()
    longitude = models.FloatField()
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "point d'enlèvement"
        verbose_name_plural = "points d'enlèvement"

    def __str__(self):
        return self.name


class DeliveryZone(models.Model):
    name = models.CharField(max_length=120, unique=True)
    fee = models.DecimalField(max_digits=12, decimal_places=0, validators=[MinValueValidator(2000)])
    is_active = models.BooleanField(default=True)
    # Zone sur la carte : un cercle (centre + rayon). Facultatif : sans cercle, la zone se choisit à la main.
    center_latitude = models.FloatField(null=True, blank=True)
    center_longitude = models.FloatField(null=True, blank=True)
    radius_km = models.FloatField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return f'{self.name} — {self.fee} FCFA'


class MerchantAccount(models.Model):
    class Provider(models.TextChoices):
        WAVE = 'wave', 'Wave'
        ORANGE_MONEY = 'orange_money', 'Orange Money'

    provider = models.CharField(max_length=20, choices=Provider.choices)
    label = models.CharField(max_length=100)
    merchant_reference = models.CharField(max_length=100, blank=True)
    qr_image = models.ImageField(upload_to='qr/', blank=True)  # QR code FIXE du compte
    is_active = models.BooleanField(default=True)

    def __str__(self):
        return f'{self.get_provider_display()} — {self.label}'


class Order(models.Model):
    class PaymentStatus(models.TextChoices):
        PENDING = 'pending', 'En attente'
        CONFIRMED = 'confirmed', 'Confirmé / rapproché'
        TO_CHECK = 'to_check', 'À vérifier'
        FAILED = 'failed', 'Échoué / annulé'
        REFUNDED = 'refunded', 'Remboursé'

    class DeliveryStatus(models.TextChoices):
        CREATED = 'created', 'Créée'
        ASSIGNED = 'assigned', 'Attribuée'
        PICKED_UP = 'picked_up', 'Récupérée'
        ON_THE_WAY = 'on_the_way', 'En route'
        DELIVERED = 'delivered', 'Livrée'
        FAILED = 'failed', 'Échec de livraison'
        CANCELLED = 'cancelled', 'Annulée'

    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name='orders')
    items_description = models.TextField(blank=True)
    items_photo = models.ImageField(upload_to='order-items/', blank=True)
    amount = models.DecimalField(max_digits=12, decimal_places=0)  # FCFA
    items_amount = models.DecimalField(max_digits=12, decimal_places=0, default=0)
    delivery_zone = models.ForeignKey(DeliveryZone, null=True, blank=True,
                                      on_delete=models.PROTECT, related_name='orders')
    delivery_fee = models.DecimalField(max_digits=12, decimal_places=0, default=0)
    pickup_name = models.CharField(max_length=150, blank=True)
    pickup_phone = models.CharField(max_length=30, blank=True)
    pickup_address = models.TextField(blank=True)
    pickup_latitude = models.FloatField(null=True, blank=True)
    pickup_longitude = models.FloatField(null=True, blank=True)
    dropoff_latitude = models.FloatField(null=True, blank=True)
    dropoff_longitude = models.FloatField(null=True, blank=True)
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True,
                               on_delete=models.SET_NULL, related_name='missions')
    class PaymentChoice(models.TextChoices):
        ONLINE = 'online', 'En ligne à la commande'
        ON_DELIVERY = 'on_delivery', 'À la livraison'

    payment_status = models.CharField(max_length=12, choices=PaymentStatus.choices,
                                      default=PaymentStatus.PENDING)
    payment_choice = models.CharField(max_length=12, choices=PaymentChoice.choices,
                                      default=PaymentChoice.ON_DELIVERY)
    delivery_status = models.CharField(max_length=12, choices=DeliveryStatus.choices,
                                       default=DeliveryStatus.CREATED)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True,
                                   on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']


class Transaction(models.Model):
    class Status(models.TextChoices):
        PENDING = 'pending', 'En attente'
        MATCHED = 'matched', 'Confirmé / rapproché'
        TO_CHECK = 'to_check', 'À vérifier'
        UNIDENTIFIED = 'unidentified', 'Non identifié'
        FAILED = 'failed', 'Échoué / annulé'
        REFUNDED = 'refunded', 'Remboursé'

    merchant_account = models.ForeignKey(MerchantAccount, on_delete=models.PROTECT,
                                         related_name='transactions')
    provider_reference = models.CharField(max_length=100)
    amount = models.DecimalField(max_digits=12, decimal_places=0)
    fees = models.DecimalField(max_digits=12, decimal_places=0, default=0)
    received_at = models.DateTimeField()
    payer_phone = models.CharField(max_length=30, blank=True)
    status = models.CharField(max_length=14, choices=Status.choices, default=Status.PENDING)
    refund_of = models.ForeignKey('self', null=True, blank=True, on_delete=models.PROTECT,
                                  related_name='refunds')
    raw_payload = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-received_at']
        constraints = [models.UniqueConstraint(fields=['merchant_account', 'provider_reference'],
                                               name='uniq_provider_reference_per_account')]


class PaymentMatch(models.Model):
    class Mode(models.TextChoices):
        AUTO = 'auto', 'Automatique'
        MANUAL = 'manual', 'Manuel'

    # OneToOne : une transaction ne peut pas être associée à plusieurs commandes
    transaction = models.OneToOneField(Transaction, on_delete=models.PROTECT, related_name='match')
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name='matches')
    mode = models.CharField(max_length=6, choices=Mode.choices)
    validated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    reason = models.TextField(blank=True)
    validated_at = models.DateTimeField(auto_now_add=True)


class DeliveryEvent(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='events')
    status = models.CharField(max_length=12, choices=Order.DeliveryStatus.choices)
    note = models.TextField(blank=True)
    proof = models.ImageField(upload_to='proofs/', blank=True)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']


class CustomerFeedback(models.Model):
    class Category(models.TextChoices):
        PICKUP_DELAY = 'pickup_delay', 'Récupération trop longue'
        DRIVER_BEHAVIOR = 'driver_behavior', 'Comportement du livreur'
        OTHER = 'other', 'Autre'

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='feedbacks')
    category = models.CharField(max_length=20, choices=Category.choices)
    message = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']


class CustomerNotification(models.Model):
    class Type(models.TextChoices):
        CREATED = 'created', 'Commande reçue'
        ASSIGNED = 'assigned', 'Livreur attribué'
        PICKED_UP = 'picked_up', 'Colis récupéré'
        ON_THE_WAY = 'on_the_way', 'En route'
        DELIVERED = 'delivered', 'Livrée'
        FAILED = 'failed', 'Échec'
        CANCELLED = 'cancelled', 'Annulée'
        PICKUP_DELAY = 'pickup_delay', 'Retard à l’enlèvement'

    class Status(models.TextChoices):
        PENDING = 'pending', 'En attente'
        SENT = 'sent', 'Envoyée'
        FAILED = 'failed', 'Échec'

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='notifications')
    event_type = models.CharField(max_length=20, choices=Type.choices, default=Type.CREATED)
    event_status = models.CharField(max_length=12, choices=Order.DeliveryStatus.choices)
    message = models.TextField()
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.PENDING)
    provider_reference = models.CharField(max_length=80, blank=True)
    error = models.TextField(blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']
        constraints = [
            models.UniqueConstraint(
                fields=['order'],
                condition=Q(event_type='pickup_delay'),
                name='uniq_pickup_delay_sms_per_order',
            ),
        ]


class AuditLog(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=60)
    object_type = models.CharField(max_length=60)
    object_id = models.CharField(max_length=40)
    details = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']


class DriverDocument(models.Model):
    """Pièce du dossier d'un livreur (photo du document). Visible uniquement par l'administrateur."""
    class Kind(models.TextChoices):
        ID_CARD = 'cni', "Carte d'identité"
        LICENSE = 'permis', 'Permis de conduire'
        REGISTRATION = 'carte_grise', 'Carte grise'
        INSURANCE = 'assurance', 'Assurance'
        PHOTO = 'photo', "Photo d'identité"
        OTHER = 'autre', 'Autre'

    REQUIRED = [Kind.ID_CARD, Kind.REGISTRATION, Kind.PHOTO, Kind.INSURANCE]

    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='documents')
    kind = models.CharField(max_length=12, choices=Kind.choices)
    number = models.CharField(max_length=60, blank=True)
    expires_on = models.DateField(null=True, blank=True)
    file = models.ImageField(upload_to='documents/')
    back_file = models.ImageField(upload_to='documents/back/', blank=True)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['kind', '-created_at']


class DeliveryOffer(models.Model):
    class Status(models.TextChoices):
        OFFERED = 'offered', 'Proposée'
        ACCEPTED = 'accepted', 'Acceptée'
        REJECTED = 'rejected', 'Refusée'
        EXPIRED = 'expired', 'Expirée'

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='offers')
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                               related_name='delivery_offers')
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OFFERED)
    offered_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    responded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-offered_at']
        constraints = [
            models.UniqueConstraint(fields=['order'], condition=Q(status='offered'),
                                    name='uniq_active_offer_per_order'),
            models.UniqueConstraint(fields=['driver'], condition=Q(status='offered'),
                                    name='uniq_active_offer_per_driver'),
        ]


class OnlinePayment(models.Model):
    """Paiement Wave / Orange Money passé par PayTech. Confirmé seulement par une notification signée."""

    class Status(models.TextChoices):
        PENDING = 'pending', 'En attente'
        PAID = 'paid', 'Payé'
        CANCELLED = 'cancelled', 'Annulé'

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name='online_payments')
    reference = models.CharField(max_length=40, unique=True)  # ref_command envoyée à PayTech
    token = models.CharField(max_length=120, blank=True)
    method = models.CharField(max_length=20, choices=MerchantAccount.Provider.choices)
    amount = models.DecimalField(max_digits=12, decimal_places=0)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    checkout_url = models.URLField(max_length=500, blank=True)
    paid_with = models.CharField(max_length=60, blank=True)  # moyen annoncé par PayTech
    payer_phone = models.CharField(max_length=30, blank=True)
    requested_by = models.CharField(max_length=12, default='customer')  # customer / driver / admin
    raw_notification = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    paid_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']


class PaySettings(models.Model):
    """Règle de rémunération des livreurs (une seule ligne)."""

    class Mode(models.TextChoices):
        PERCENT = 'percent', 'Pourcentage du tarif de livraison'
        FIXED = 'fixed', 'Montant fixe par course'

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    mode = models.CharField(max_length=8, choices=Mode.choices, default=Mode.PERCENT)
    value = models.DecimalField(max_digits=10, decimal_places=0, default=0,
                                validators=[MinValueValidator(0)])  # % ou FCFA
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    updated_at = models.DateTimeField(auto_now=True)

    @classmethod
    def current(cls):
        return cls.objects.get_or_create(pk=1)[0]

    def earning_for(self, order):
        if self.mode == self.Mode.FIXED:
            return self.value
        from decimal import ROUND_HALF_UP, Decimal
        return (Decimal(order.amount) * self.value / 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP)


class DriverPayout(models.Model):
    """Versement fait par l'entreprise à un livreur ; solde toutes ses courses non payées."""
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='payouts')
    amount = models.DecimalField(max_digits=12, decimal_places=0)
    method = models.CharField(max_length=20, blank=True)  # wave, orange_money, especes
    note = models.CharField(max_length=300, blank=True)
    paid_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name='+')
    paid_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-paid_at']


class DriverEarning(models.Model):
    """Gain d'un livreur pour une course livrée."""
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='earnings')
    order = models.OneToOneField(Order, on_delete=models.PROTECT, related_name='earning')
    amount = models.DecimalField(max_digits=12, decimal_places=0, default=0)
    payout = models.ForeignKey(DriverPayout, null=True, blank=True, on_delete=models.PROTECT,
                               related_name='earnings')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']


class WebPushKeys(models.Model):
    """Clés VAPID des notifications, créées automatiquement au premier besoin (une seule ligne)."""
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    public_key = models.CharField(max_length=200)
    private_pem = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)


class PushSubscription(models.Model):
    """Un téléphone ou navigateur qui accepte les alertes pour un utilisateur."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='push_subscriptions')
    endpoint = models.TextField()
    endpoint_hash = models.CharField(max_length=64, unique=True)
    p256dh = models.CharField(max_length=200)
    auth = models.CharField(max_length=100)
    user_agent = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_sent_at = models.DateTimeField(null=True, blank=True)


class DriverRating(models.Model):
    """Note donnée par le client au livreur, une par commande livrée (modifiable)."""
    order = models.OneToOneField(Order, on_delete=models.CASCADE, related_name='rating')
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='ratings')
    stars = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    comment = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        constraints = [models.CheckConstraint(condition=Q(stars__gte=1) & Q(stars__lte=5), name='rating_stars_1_5')]


class CompanyInfo(models.Model):
    """Coordonnées de l'entreprise imprimées sur les reçus et relevés (une seule ligne)."""
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    name = models.CharField(max_length=150, default='Nio Far Logistic')
    address = models.CharField(max_length=300, blank=True)
    phone = models.CharField(max_length=60, blank=True)
    email = models.CharField(max_length=150, blank=True)
    ninea = models.CharField(max_length=60, blank=True)
    rccm = models.CharField(max_length=60, blank=True)
    legal_mention = models.CharField(max_length=300, blank=True)  # ex. « TVA non applicable »
    updated_at = models.DateTimeField(auto_now=True)

    @classmethod
    def current(cls):
        return cls.objects.get_or_create(pk=1)[0]


class MonthlyStatement(models.Model):
    """Relevé mensuel d'un expéditeur : son numéro est attribué une fois et ne change plus."""
    number = models.CharField(max_length=30, unique=True)
    month = models.DateField()  # 1er jour du mois
    sender_phone = models.CharField(max_length=20)  # chiffres seulement
    sender_name = models.CharField(max_length=150)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-month', 'number']
        constraints = [models.UniqueConstraint(fields=['month', 'sender_phone'], name='uniq_statement_per_sender_month')]
