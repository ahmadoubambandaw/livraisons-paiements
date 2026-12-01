from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import (AuditLog, Customer, DeliveryEvent, MerchantAccount, Order,
                     PaymentMatch, Transaction, User)

admin.site.register(User, UserAdmin)
for m in (Customer, MerchantAccount, Order, Transaction, PaymentMatch, DeliveryEvent, AuditLog):
    admin.site.register(m)
