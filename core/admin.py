from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import (AuditLog, Customer, CustomerFeedback, CustomerNotification, DeliveryEvent,
                     DeliveryOffer, DriverDocument, MerchantAccount, Order, PaymentMatch,
                     PickupLocation, Transaction, User)

admin.site.register(User, UserAdmin)
for m in (DriverDocument, Customer, PickupLocation, MerchantAccount, Order, Transaction, PaymentMatch,
          DeliveryEvent, DeliveryOffer, CustomerFeedback, CustomerNotification, AuditLog):
    admin.site.register(m)
