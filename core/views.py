from django.db.models import Sum
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from . import services
from .models import AuditLog, Customer, DriverDocument, MerchantAccount, Order, Transaction, User
from .permissions import IsAdminRole
from .serializers import (AuditLogSerializer, CustomerSerializer, DeliveryStatusSerializer, DriverDocumentSerializer,
                          DriverOrderSerializer, ManualMatchSerializer,
                          MerchantAccountAdminSerializer, MerchantAccountPublicSerializer,
                          OrderSerializer, PaymentClaimSerializer, TransactionImportSerializer,
                          TransactionSerializer, UserSerializer)

T, O = Transaction.Status, Order.PaymentStatus


class MeView(APIView):
    def get(self, request):
        return Response(UserSerializer(request.user).data)


class UserViewSet(viewsets.ModelViewSet):
    queryset = User.objects.prefetch_related('documents').order_by('id')
    serializer_class = UserSerializer
    permission_classes = [IsAdminRole]

    def perform_destroy(self, instance):  # désactiver plutôt que supprimer
        instance.is_active = False
        instance.save(update_fields=['is_active'])
        services.audit(self.request.user, 'user.deactivated', instance)


class DriverDocumentViewSet(viewsets.ModelViewSet):
    """Pièces des livreurs : réservé à l'administrateur."""
    queryset = DriverDocument.objects.all()
    serializer_class = DriverDocumentSerializer
    permission_classes = [IsAdminRole]
    http_method_names = ['get', 'post', 'patch', 'delete']

    def get_queryset(self):
        qs = super().get_queryset()
        if v := self.request.query_params.get('driver'):
            qs = qs.filter(driver=v)
        return qs

    def perform_create(self, serializer):
        doc = serializer.save(uploaded_by=self.request.user)
        services.audit(self.request.user, 'driver_document.added', doc.driver, kind=doc.kind)

    def perform_destroy(self, instance):
        services.audit(self.request.user, 'driver_document.deleted', instance.driver, kind=instance.kind)
        instance.file.delete(save=False)
        instance.delete()


class CustomerViewSet(viewsets.ModelViewSet):
    queryset = Customer.objects.all().order_by('-id')
    serializer_class = CustomerSerializer
    permission_classes = [IsAdminRole]


class MerchantAccountViewSet(viewsets.ModelViewSet):
    queryset = MerchantAccount.objects.all().order_by('id')

    def get_permissions(self):
        if self.action in ('list', 'retrieve'):
            return [IsAuthenticated()]
        return [IsAdminRole()]

    def get_serializer_class(self):
        return (MerchantAccountAdminSerializer if self.request.user.is_admin_role
                else MerchantAccountPublicSerializer)

    def get_queryset(self):
        qs = super().get_queryset()
        return qs if self.request.user.is_admin_role else qs.filter(is_active=True)

    def perform_update(self, serializer):
        obj = serializer.save()
        services.audit(self.request.user, 'merchant_account.updated', obj)


class OrderViewSet(viewsets.ModelViewSet):
    queryset = Order.objects.select_related('customer').prefetch_related('events').order_by('-created_at')

    def get_permissions(self):
        if self.action in ('list', 'retrieve', 'delivery_status', 'payment_claim'):
            return [IsAuthenticated()]
        return [IsAdminRole()]

    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.user.is_admin_role:
            for p in ('payment_status', 'delivery_status', 'driver'):
                if v := self.request.query_params.get(p):
                    qs = qs.filter(**{p: v})
            return qs
        return qs.filter(driver=self.request.user)  # le livreur ne voit que ses missions

    def get_serializer_class(self):
        return OrderSerializer if self.request.user.is_admin_role else DriverOrderSerializer

    def perform_create(self, serializer):
        order = serializer.save(created_by=self.request.user)
        if order.driver:
            services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, self.request.user)
        services.audit(self.request.user, 'order.created', order, amount=str(order.amount))

    def perform_update(self, serializer):
        before = serializer.instance.driver_id
        order = serializer.save()
        if order.driver_id != before and order.driver:
            services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, self.request.user)
        services.audit(self.request.user, 'order.updated', order)

    @action(detail=True, methods=['post'], url_path='delivery-status')
    def delivery_status(self, request, pk=None):
        order = self.get_object()  # livreur : uniquement ses missions
        s = DeliveryStatusSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        services.add_delivery_event(order, s.validated_data['status'], request.user,
                                    s.validated_data.get('note', ''), s.validated_data.get('proof'))
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'], url_path='payment-claim')
    def payment_claim(self, request, pk=None):
        """Le livreur signale que le client affirme avoir payé. N'altère AUCUNE donnée financière."""
        order = self.get_object()
        s = PaymentClaimSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        services.audit(request.user, 'order.payment_claim_reported', order,
                       note=s.validated_data.get('note', ''))
        return Response({'detail': "Signalement enregistré. Le paiement reste à vérifier par l'administrateur."})


class TransactionViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = Transaction.objects.select_related('merchant_account', 'match').order_by('-received_at')
    serializer_class = TransactionSerializer
    permission_classes = [IsAdminRole]

    def get_queryset(self):
        qs = super().get_queryset()
        for p in ('status', 'merchant_account'):
            if v := self.request.query_params.get(p):
                qs = qs.filter(**{p: v})
        if q := self.request.query_params.get('q'):
            qs = qs.filter(provider_reference__icontains=q)
        return qs

    @action(detail=False, methods=['post'], url_path='import')
    def import_transactions(self, request):
        """Import manuel (ou webhook interne) : objet unique ou liste. Idempotent par référence."""
        many = isinstance(request.data, list)
        s = TransactionImportSerializer(data=request.data, many=many)
        s.is_valid(raise_exception=True)
        out = []
        for row in (s.validated_data if many else [s.validated_data]):
            tx, created = services.record_transaction(
                account=row['merchant_account'], reference=row['provider_reference'],
                amount=row['amount'], fees=row['fees'], received_at=row['received_at'],
                payer_phone=row['payer_phone'], provider_status=row['provider_status'],
                raw=request.data if not many else {}, user=request.user)
            out.append({**TransactionSerializer(tx).data, 'duplicate': not created})
        return Response(out if many else out[0], status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def match(self, request, pk=None):
        s = ManualMatchSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            services.manual_match(self.get_object(), s.validated_data['order'],
                                  request.user, s.validated_data['reason'])
        except services.MatchError as e:
            return Response({'detail': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(TransactionSerializer(self.get_object()).data)


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = AuditLog.objects.all()
    serializer_class = AuditLogSerializer
    permission_classes = [IsAdminRole]


class DashboardView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        zero = lambda v: v or 0
        confirmed = Transaction.objects.filter(status=T.MATCHED).aggregate(a=Sum('amount'), f=Sum('fees'))
        refunds = zero(Transaction.objects.filter(status=T.REFUNDED).aggregate(a=Sum('amount'))['a'])
        pending = zero(Order.objects.filter(payment_status__in=[O.PENDING, O.TO_CHECK])
                       .aggregate(a=Sum('amount'))['a'])
        fees = zero(confirmed['f'])
        total = zero(confirmed['a'])
        return Response({
            'confirmed_total': total,
            'pending_total': pending,
            'fees': fees,
            'refunds': refunds,
            'net_estimated': total - fees - refunds,
            'available_balance': None,  # affiché seulement si récupérable auprès du prestataire
            'orders_today': Order.objects.filter(created_at__date=timezone.localdate()).count(),
            'deliveries_in_progress': Order.objects.filter(
                delivery_status__in=['assigned', 'picked_up', 'on_the_way']).count(),
            'transactions_to_check': Transaction.objects.filter(status__in=[T.TO_CHECK, T.UNIDENTIFIED]).count(),
        })
