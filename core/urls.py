from django.urls import include, path
from rest_framework.authtoken.views import obtain_auth_token
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register('users', views.UserViewSet)
router.register('driver-documents', views.DriverDocumentViewSet)
router.register('customers', views.CustomerViewSet)
router.register('merchant-accounts', views.MerchantAccountViewSet)
router.register('orders', views.OrderViewSet)
router.register('transactions', views.TransactionViewSet)
router.register('audit-logs', views.AuditLogViewSet)

urlpatterns = [
    path('auth/login/', obtain_auth_token),
    path('me/', views.MeView.as_view()),
    path('dashboard/', views.DashboardView.as_view()),
    path('', include(router.urls)),
]
