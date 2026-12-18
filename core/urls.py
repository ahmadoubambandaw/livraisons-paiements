from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register('users', views.UserViewSet)
router.register('driver-documents', views.DriverDocumentViewSet)
router.register('customers', views.CustomerViewSet)
router.register('delivery-zones', views.DeliveryZoneViewSet)
router.register('merchant-accounts', views.MerchantAccountViewSet)
router.register('orders', views.OrderViewSet)
router.register('transactions', views.TransactionViewSet)
router.register('audit-logs', views.AuditLogViewSet)

urlpatterns = [
    path('auth/login/', views.LoginView.as_view()),
    path('auth/read-document/', views.DocumentReadView.as_view()),
    path('auth/register/', views.AccountRegistrationView.as_view()),
    path('tracking/', views.PublicTrackingView.as_view()),
    path('tracking/live/', views.PublicTrackingLiveView.as_view()),
    path('tracking/cancel/', views.PublicOrderCancelView.as_view()),
    path('tracking/feedback/', views.PublicOrderFeedbackView.as_view()),
    path('tracking/rate/', views.PublicRatingView.as_view()),
    path('tracking/receipt/', views.PublicReceiptView.as_view()),
    path('company/', views.CompanyInfoView.as_view()),
    path('statements/', views.StatementsView.as_view()),
    path('statements/pdf/', views.StatementPdfView.as_view()),
    path('public/orders/', views.PublicOrderView.as_view()),
    path('public/orders/pay/', views.PublicPaymentView.as_view()),
    path('public/payment-options/', views.PaymentOptionsView.as_view()),
    path('public/company/', views.PublicCompanyView.as_view()),
    path('payments/paytech/ipn/', views.PayTechNotificationView.as_view()),
    path('health/', views.HealthView.as_view()),
    path('geocode/', views.GeocodeView.as_view()),
    path('pickup-location/', views.PickupLocationView.as_view()),
    path('driver/availability/', views.DriverAvailabilityView.as_view()),
    path('driver/offers/', views.DriverOffersView.as_view()),
    path('driver/offers/<int:pk>/respond/', views.DriverOfferResponseView.as_view()),
    path('driver/open-orders/', views.DriverOpenOrdersView.as_view()),
    path('driver/open-orders/<int:pk>/take/', views.DriverTakeOrderView.as_view()),
    path('driver/tour/', views.DriverTourView.as_view()),
    path('driver/tour/picked-up/', views.DriverTourPickupView.as_view()),
    path('assistant/chat/', views.AssistantChatView.as_view()),
    path('assistant/execute/', views.AssistantActionView.as_view()),
    path('me/', views.MeView.as_view()),
    path('dashboard/', views.DashboardView.as_view()),
    path('pay-settings/', views.PaySettingsView.as_view()),
    path('stats/', views.StatsView.as_view()),
    path('push/key/', views.PushKeyView.as_view()),
    path('push/subscribe/', views.PushSubscribeView.as_view()),
    path('push/test/', views.PushTestView.as_view()),
    path('earnings/', views.EarningsView.as_view()),
    path('earnings/drivers/<int:pk>/', views.DriverEarningsDetailView.as_view()),
    path('earnings/payouts/', views.PayoutView.as_view()),
    path('driver/earnings/', views.MyEarningsView.as_view()),
    path('', include(router.urls)),
]
