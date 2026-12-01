from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import (AuditLog, Customer, DeliveryEvent, DriverDocument, MerchantAccount, Order,
                     PaymentMatch, Transaction, User)

admin.site.register(User, UserAdmin)
for m in (DriverDocument, Customer, MerchantAccount, Order, Transaction, PaymentMatch, DeliveryEvent, AuditLog):
    admin.site.register(m)
