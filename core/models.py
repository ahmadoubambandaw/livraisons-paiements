from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    class Role(models.TextChoices):
        ADMIN = 'admin', 'Administrateur'
        DRIVER = 'driver', 'Livreur'

    role = models.CharField(max_length=10, choices=Role.choices, default=Role.DRIVER)
    phone = models.CharField(max_length=30, blank=True)
    matricule = models.CharField(max_length=30, blank=True)  # plaque du véhicule du livreur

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

    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name='orders')
    items_description = models.TextField()
    amount = models.DecimalField(max_digits=12, decimal_places=0)  # FCFA
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True,
                               on_delete=models.SET_NULL, related_name='missions')
    payment_status = models.CharField(max_length=12, choices=PaymentStatus.choices,
                                      default=PaymentStatus.PENDING)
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

    REQUIRED = [Kind.ID_CARD, Kind.LICENSE, Kind.REGISTRATION, Kind.PHOTO]

    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='documents')
    kind = models.CharField(max_length=12, choices=Kind.choices)
    number = models.CharField(max_length=60, blank=True)
    expires_on = models.DateField(null=True, blank=True)
    file = models.ImageField(upload_to='documents/')
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['kind', '-created_at']
