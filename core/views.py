from django.conf import settings
from django.db import transaction as db_transaction
from django.db.models import Sum
from django.core import signing
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.authtoken.models import Token
from rest_framework.authtoken.views import ObtainAuthToken

from . import assistant, dispatch, earnings, paytech, push, services
from .dispatch import process_dispatch
from .models import (AuditLog, Customer, CustomerFeedback, CustomerNotification, DeliveryOffer, DriverPayout, DriverRating, PaySettings,
                     DeliveryZone, DriverDocument, MerchantAccount, Order, PickupLocation,
                     Transaction, User)
from .notifications import (NotificationDeliveryError, notify_overdue_pickup,
                            notify_overdue_pickups, retry_customer_notification)
from .permissions import IsAdminRole
from .serializers import (AuditLogSerializer, CustomerSerializer, DeliveryStatusSerializer, DriverDocumentSerializer,
                          DriverOrderSerializer, ManualMatchSerializer,
                          MerchantAccountAdminSerializer, MerchantAccountPublicSerializer,
                          AccountRegistrationSerializer, OrderSerializer, PaymentClaimSerializer, PublicTrackingSerializer, TransactionImportSerializer,
                          TransactionSerializer, UserSerializer, AssistantActionSerializer,
                          AssistantChatSerializer, AssistantCreateOrderSerializer, AssistantDeliveryStatusSerializer,
                          AssistantMatchPaymentSerializer, DriverAvailabilitySerializer,
                          DriverOfferResponseSerializer, DeliveryZoneSerializer, OrderReleaseSerializer,
                          PickupLocationSerializer,
                          PublicFeedbackSerializer, PublicOrderCancelSerializer, PublicOrderSerializer,
                          CustomerFeedbackSerializer, PublicTrackingLiveSerializer,
                          CustomerNotificationRetrySerializer, CustomerNotificationSerializer,
                          OnlinePaymentStartSerializer, PublicPaymentSerializer,
                          PaySettingsSerializer, PayoutSerializer, PublicRatingSerializer, CompanyInfoSerializer)

T, O = Transaction.Status, Order.PaymentStatus


def _verified_public_order(values):
    order = Order.objects.select_related('customer', 'driver').prefetch_related(
        'events', 'feedbacks',
    ).filter(pk=values['order_id']).first()
    phone = ''.join(ch for ch in values['phone'] if ch.isdigit())
    actual_phone = ''.join(ch for ch in (order.customer.phone if order else '') if ch.isdigit())
    if not order or not phone or phone != actual_phone:
        return None
    return order


def _rating_of(order):
    rating = DriverRating.objects.filter(order=order).first()
    return {'stars': rating.stars, 'comment': rating.comment} if rating else None


def _public_tracking_data(order):
    driver_is_live = bool(
        order.driver
        and order.delivery_status in dispatch.ACTIVE_STATUSES
        and dispatch.driver_is_live(order.driver)
    )
    assigned_at = dispatch.pickup_assigned_at(order)
    driver = order.driver if order.driver and order.delivery_status in dispatch.ACTIVE_STATUSES else None
    driver_photo = None
    if driver:
        photo = driver.documents.filter(kind=DriverDocument.Kind.PHOTO).order_by('-created_at').first()
        driver_photo = photo.file.url if photo and photo.file else None
    actual_phone = ''.join(ch for ch in order.customer.phone if ch.isdigit())
    return {
        'id': order.id,
        'items_description': order.items_description,
        'items_photo': order.items_photo.url if order.items_photo else None,
        'delivery_status': order.delivery_status,
        'payment_status': order.payment_status,
        'payment_choice': order.payment_choice,
        'amount': order.amount,
        'can_pay_online': (paytech.is_configured()
                           and order.payment_status in (O.PENDING, O.TO_CHECK)
                           and order.delivery_status != Order.DeliveryStatus.CANCELLED),
        'created_at': order.created_at,
        'can_cancel': order.delivery_status in (
            Order.DeliveryStatus.CREATED,
            Order.DeliveryStatus.ASSIGNED,
        ),
        'pickup_latitude': order.pickup_latitude,
        'pickup_longitude': order.pickup_longitude,
        'dropoff_latitude': order.dropoff_latitude,
        'dropoff_longitude': order.dropoff_longitude,
        'driver_latitude': order.driver.latitude if driver_is_live else None,
        'driver_longitude': order.driver.longitude if driver_is_live else None,
        'driver_location_updated_at': order.driver.location_updated_at if driver_is_live else None,
        # Fiche du livreur, visible seulement pendant la course (jamais ses pièces ni leurs numéros).
        'driver_name': (driver.get_full_name() or driver.username) if driver else '',
        'driver_phone': driver.phone if driver else '',
        'driver_photo': driver_photo,
        'driver_vehicle': driver.matricule if driver else '',
        'driver_zone': driver.zone if driver else '',
        'pickup_assigned_at': assigned_at,
        'feedbacks': CustomerFeedbackSerializer(order.feedbacks.all(), many=True).data,
        'receipt_available': order.payment_status == O.CONFIRMED,
        'can_rate': order.delivery_status == Order.DeliveryStatus.DELIVERED and order.driver_id is not None,
        'rated_driver_name': (order.driver.first_name or order.driver.username) if order.driver_id else '',
        'rating': _rating_of(order),
        'events': [
            {
                'status': event.status,
                'note': event.note,
                'proof': event.proof.url if event.proof else None,
                'created_at': event.created_at,
            }
            for event in order.events.order_by('created_at')
        ],
        'live_token': signing.dumps(
            {'order_id': order.pk, 'phone': actual_phone},
            salt='public-tracking-live',
        ),
    }


class LoginView(ObtainAuthToken):
    """Connexion par jeton ; distingue un compte en attente de validation d'un mauvais mot de passe.
    Bloquée après plusieurs échecs (django-axes) : voir AXES_FAILURE_LIMIT dans settings.py."""

    def post(self, request, *args, **kwargs):
        from axes.handlers.proxy import AxesProxyHandler
        username = str(request.data.get('username', '')).strip()
        password = str(request.data.get('password', ''))
        if AxesProxyHandler.is_locked(request, credentials={'username': username}):
            return Response({'detail': 'Trop de tentatives. Réessayez dans une heure.', 'code': 'locked'},
                            status=status.HTTP_403_FORBIDDEN)
        user = User.objects.filter(username__iexact=username).first() if username else None
        if user and not user.is_active and user.check_password(password):
            return Response({'detail': 'Votre compte est en attente de validation par l’administration. '
                                       'Vous pourrez vous connecter dès son activation.', 'code': 'pending'},
                            status=status.HTTP_403_FORBIDDEN)
        # Identifiant insensible aux majuscules et aux espaces autour.
        serializer = self.get_serializer(data={'username': user.username if user else username, 'password': password},
                                         context={'request': request})
        serializer.is_valid(raise_exception=True)
        token, _ = Token.objects.get_or_create(user=serializer.validated_data['user'])
        return Response({'token': token.key})


class HealthView(APIView):
    """Appelé toutes les 10 minutes par GitHub Actions : garde Render éveillé et fait avancer
    les tâches automatiques (propositions de courses expirées, alertes de retard d'enlèvement)."""
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'health'

    def get(self, request):
        import logging
        try:
            process_dispatch()
            notify_overdue_pickups()
        except Exception:  # le réveil ne doit jamais échouer à cause d'une tâche
            logging.getLogger(__name__).exception('Tâches automatiques en échec')
        return Response({'status': 'ok', 'time': timezone.now()})


class GeocodeView(APIView):
    """Adresses pour le formulaire de commande : ?q=texte (recherche, +lat/lon en biais de proximité
    facultatif, ex. nom d'enseigne proche du client) ou ?lat=&lon= (adresse d'un point)."""
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'geocoding'

    def get(self, request):
        from . import geocoding
        query = request.query_params.get('q', '').strip()
        try:
            if query:
                if len(query) < 2:
                    return Response({'results': []})
                try:
                    bias_lat = float(request.query_params['lat'])
                    bias_lon = float(request.query_params['lon'])
                except (KeyError, ValueError):
                    bias_lat = bias_lon = None
                return Response({'results': geocoding.search(query, bias_lat, bias_lon)})
            try:
                latitude = float(request.query_params['lat'])
                longitude = float(request.query_params['lon'])
            except (KeyError, ValueError):
                return Response({'detail': 'Indiquez q, ou lat et lon.'}, status=status.HTTP_400_BAD_REQUEST)
            if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                return Response({'detail': 'Coordonnées invalides.'}, status=status.HTTP_400_BAD_REQUEST)
            return Response({'label': geocoding.reverse(latitude, longitude)})
        except geocoding.GeocodingUnavailable:
            return Response({'detail': 'Le service de recherche d’adresses est indisponible.'},
                            status=status.HTTP_503_SERVICE_UNAVAILABLE)


class DocumentReadView(APIView):
    """Inscription livreur : lit la photo d'une pièce et renvoie les champs à pré-remplir."""
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'document_reading'
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        from .document_reader import DocumentReadError, read_document
        from .serializers import DocumentReadSerializer
        serializer = DocumentReadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        try:
            return Response(read_document(values['kind'], values['file'], values.get('back_file')))
        except DocumentReadError as error:
            # « reason » : code technique court (ex. HTTP_429, SAFETY) pour le diagnostic, sans donnée sensible.
            reason = error.args[1] if len(error.args) > 1 else ''
            return Response({'detail': error.args[0], 'reason': reason}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


class AccountRegistrationView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_registration'
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        serializer = AccountRegistrationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response({'detail': 'Demande envoyée. Votre compte sera accessible après validation par l’administration.',
                         'username': user.username}, status=status.HTTP_201_CREATED)


class PublicTrackingView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_tracking'

    def post(self, request):
        serializer = PublicTrackingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        order = _verified_public_order(serializer.validated_data)
        if not order:
            return Response({'detail': 'Commande introuvable. Vérifiez le numéro et le téléphone.'}, status=status.HTTP_404_NOT_FOUND)
        notify_overdue_pickup(order)
        return Response(_public_tracking_data(order))


class PublicTrackingLiveView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_tracking_live'

    def post(self, request):
        serializer = PublicTrackingLiveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            values = signing.loads(
                serializer.validated_data['token'],
                salt='public-tracking-live',
                max_age=24 * 60 * 60,
            )
        except signing.BadSignature:
            return Response({'detail': 'Session de suivi expirée. Vérifiez à nouveau votre commande.'},
                            status=status.HTTP_401_UNAUTHORIZED)
        order = _verified_public_order(values)
        if not order:
            return Response({'detail': 'Commande introuvable. Vérifiez à nouveau vos informations.'},
                            status=status.HTTP_404_NOT_FOUND)
        notify_overdue_pickup(order)
        return Response(_public_tracking_data(order))


class PublicOrderCancelView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_tracking'

    def post(self, request):
        serializer = PublicOrderCancelSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        order = _verified_public_order(values)
        if not order:
            return Response({'detail': 'Commande introuvable. Vérifiez le numéro et le téléphone.'},
                            status=status.HTTP_404_NOT_FOUND)
        try:
            services.cancel_order(order, None, values['reason'])
        except services.OrderActionError as error:
            return Response({'detail': str(error)}, status=status.HTTP_409_CONFLICT)
        process_dispatch()
        return Response({'detail': 'Commande annulée.'})


def _pdf_response(content, filename):
    from django.http import HttpResponse
    response = HttpResponse(content, content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    response['Cache-Control'] = 'private, no-store'
    return response


class PublicReceiptView(APIView):
    """Reçu PDF d'une commande payée, pour le client (lien signé de la page de suivi)."""
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_tracking_live'

    def get(self, request):
        from . import pdf_documents
        try:
            values = signing.loads(request.query_params.get('token', ''), salt='public-tracking-live',
                                   max_age=24 * 60 * 60)
        except signing.BadSignature:
            return Response({'detail': 'Lien expiré. Rouvrez le suivi de votre commande.'},
                            status=status.HTTP_403_FORBIDDEN)
        order = _verified_public_order(values)
        if not order or order.payment_status != O.CONFIRMED:
            return Response({'detail': 'Le reçu est disponible une fois le paiement confirmé.'},
                            status=status.HTTP_404_NOT_FOUND)
        return _pdf_response(*pdf_documents.receipt_pdf(order))


class CompanyInfoView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        from .models import CompanyInfo
        return Response(CompanyInfoSerializer(CompanyInfo.current()).data)

    def put(self, request):
        from .models import CompanyInfo
        s = CompanyInfoSerializer(CompanyInfo.current(), data=request.data)
        s.is_valid(raise_exception=True)
        s.save()
        services.audit(request.user, 'company.updated', s.instance)
        return Response(s.data)


def _month_param(request):
    from datetime import date
    raw = request.query_params.get('month') or timezone.localdate().strftime('%Y-%m')
    try:
        year, month = (int(x) for x in raw.split('-')[:2])
        return date(year, month, 1)
    except (ValueError, TypeError):
        return None


class StatementsView(APIView):
    """Expéditeurs livrés dans le mois (?month=AAAA-MM), pour éditer leurs relevés."""
    permission_classes = [IsAdminRole]

    def get(self, request):
        from . import pdf_documents
        month = _month_param(request)
        if not month:
            return Response({'detail': 'Mois invalide (format AAAA-MM).'}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'month': month.strftime('%Y-%m'), 'senders': pdf_documents.senders(month)})


class StatementPdfView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        from . import pdf_documents
        month = _month_param(request)
        if not month:
            return Response({'detail': 'Mois invalide (format AAAA-MM).'}, status=status.HTTP_400_BAD_REQUEST)
        result = pdf_documents.statement_pdf(month, request.query_params.get('phone', ''))
        if not result:
            return Response({'detail': 'Aucune livraison pour cet expéditeur ce mois-ci.'},
                            status=status.HTTP_404_NOT_FOUND)
        content, filename, statement = result
        services.audit(request.user, 'statement.generated', statement, number=statement.number)
        return _pdf_response(content, filename)


class PublicRatingView(APIView):
    """Le client note le livreur (1 à 5 étoiles) une fois le colis livré. Il peut corriger sa note."""
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_tracking'

    def post(self, request):
        s = PublicRatingSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        order = _verified_public_order(s.validated_data)
        if not order:
            return Response({'detail': 'Commande introuvable. Vérifiez le numéro et le téléphone.'},
                            status=status.HTTP_404_NOT_FOUND)
        if order.delivery_status != Order.DeliveryStatus.DELIVERED or not order.driver_id:
            return Response({'detail': 'Vous pourrez noter le livreur une fois le colis livré.'},
                            status=status.HTTP_400_BAD_REQUEST)
        rating, created = DriverRating.objects.update_or_create(
            order=order, defaults={'driver_id': order.driver_id, 'stars': s.validated_data['stars'],
                                   'comment': s.validated_data['comment'].strip()})
        services.audit(None, 'driver.rated', order, driver=order.driver_id, stars=rating.stars,
                       comment=rating.comment)
        if rating.stars <= 2:
            admins = User.objects.filter(role=User.Role.ADMIN, is_active=True)
            push.notify_users(admins, title=f'⚠️ Note {rating.stars}/5 — commande #{order.pk}',
                              body=rating.comment or 'Un client est mécontent de sa livraison.',
                              url=f'/#orders?open={order.pk}', tag=f'rating-{order.pk}')
        return Response({'detail': 'Merci pour votre note !' if created else 'Votre note a été mise à jour.',
                         'rating': {'stars': rating.stars, 'comment': rating.comment}},
                        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class PublicOrderFeedbackView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_tracking'

    def post(self, request):
        serializer = PublicFeedbackSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        order = _verified_public_order(values)
        if not order:
            return Response({'detail': 'Commande introuvable. Vérifiez le numéro et le téléphone.'},
                            status=status.HTTP_404_NOT_FOUND)
        feedback = CustomerFeedback.objects.create(
            order=order,
            category=values['category'],
            message=values.get('message', ''),
        )
        services.audit(
            None,
            'customer.feedback.submitted',
            order,
            category=feedback.category,
            message=feedback.message,
        )
        return Response({
            'detail': 'Votre retour a été transmis à l’administration.',
            'feedback': CustomerFeedbackSerializer(feedback).data,
        }, status=status.HTTP_201_CREATED)


def _app_url():
    if settings.PUBLIC_APP_URL:
        return settings.PUBLIC_APP_URL.rstrip('/')
    https = [o for o in settings.CORS_ALLOWED_ORIGINS if o.startswith('https://')]
    return (https or settings.CORS_ALLOWED_ORIGINS or ['http://localhost:5173'])[0].rstrip('/')


def _start_online_payment(request, order, method, requested_by):
    if settings.PUBLIC_API_URL:
        ipn_url = settings.PUBLIC_API_URL.rstrip('/') + '/api/payments/paytech/ipn/'
    else:
        ipn_url = request.build_absolute_uri('/api/payments/paytech/ipn/')
    back = f'{_app_url()}/?suivi={order.pk}'
    try:
        payment = paytech.start_checkout(order, method, ipn_url=ipn_url, requested_by=requested_by,
                                         success_url=back + '&paiement=ok',
                                         cancel_url=back + '&paiement=annule')
    except paytech.PayTechError as exc:
        return Response({'detail': str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE
                        if not paytech.is_configured() or 'injoignable' in str(exc) or 'répondu' in str(exc)
                        else status.HTTP_400_BAD_REQUEST)
    services.audit(request.user if request.user.is_authenticated else None, 'payment.online.started',
                   order, reference=payment.reference, method=method, by=requested_by)
    return Response({'checkout_url': payment.checkout_url, 'reference': payment.reference,
                     'amount': payment.amount, 'method': method})


class PublicPaymentView(APIView):
    """Le client ouvre la page de paiement Wave / Orange Money de sa commande."""
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_payment'

    def post(self, request):
        s = PublicPaymentSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        order = _verified_public_order(s.validated_data)
        if not order:
            return Response({'detail': 'Commande introuvable avec ce numéro.'}, status=status.HTTP_404_NOT_FOUND)
        return _start_online_payment(request, order, s.validated_data['method'], 'customer')


class PaymentOptionsView(APIView):
    """Indique au site public si le paiement en ligne est disponible."""
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response({'online': paytech.is_configured(), 'methods': ['wave', 'orange_money']})


class PublicCompanyView(APIView):
    """Coordonnées publiques de l'entreprise (mentions légales, contact) pour les pages du site."""
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        from .models import CompanyInfo
        info = CompanyInfo.current()
        return Response({k: getattr(info, k) for k in ('name', 'address', 'phone', 'email', 'ninea', 'rccm')})


class PayTechNotificationView(APIView):
    """Notification de paiement (IPN) envoyée par PayTech. Seule preuve acceptée d'un paiement en ligne."""
    permission_classes = [AllowAny]
    authentication_classes = []
    parser_classes = [JSONParser, FormParser, MultiPartParser]

    def post(self, request):
        data = {k: (v[0] if isinstance(v, list) and len(v) == 1 else v)
                for k, v in (request.data.lists() if hasattr(request.data, 'lists') else request.data.items())}
        result = paytech.handle_notification(data)
        code = status.HTTP_403_FORBIDDEN if result == 'signature invalide' else status.HTTP_200_OK
        return Response({'result': result}, status=code)


class PublicOrderView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'public_order'

    def post(self, request):
        serializer = PublicOrderSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        with db_transaction.atomic():
            customer = Customer.objects.create(
                name=values['customer_name'],
                phone=values['customer_phone'],
                address=values['customer_address'],
            )
            order = services.create_priced_order(
                customer=customer,
                items_description=values.get('items_description', ''),
                items_photo=values.get('items_photo', ''),
                delivery_zone=values['delivery_zone'],
                pickup_name=values['pickup_name'],
                pickup_phone=values['pickup_phone'],
                pickup_address=values['pickup_address'],
                pickup_latitude=values['pickup_latitude'],
                pickup_longitude=values['pickup_longitude'],
                dropoff_latitude=values.get('dropoff_latitude'),
                dropoff_longitude=values.get('dropoff_longitude'),
                payment_choice=values.get('payment_choice', Order.PaymentChoice.ON_DELIVERY),
            )
            services.audit(None, 'order.created.public', order, amount=str(order.amount),
                           delivery_zone=order.delivery_zone.name,
                           delivery_fee=str(order.delivery_fee))
            push.notify_admins_new_order(order)
        process_dispatch()
        sms_status = order.notifications.filter(
            event_status=Order.DeliveryStatus.CREATED
        ).values_list('status', flat=True).first()
        return Response({
            'id': order.pk,
            'delivery_zone': order.delivery_zone.name,
            'delivery_fee': order.delivery_fee,
            'amount': order.amount,
            'delivery_status': order.delivery_status,
            'sms_status': sms_status,
            'payment_choice': order.payment_choice,
            'detail': "Commande enregistrée. L'affectation d'un livreur démarre automatiquement.",
        }, status=status.HTTP_201_CREATED)


class DeliveryZoneViewSet(viewsets.ModelViewSet):
    queryset = DeliveryZone.objects.all()
    serializer_class = DeliveryZoneSerializer
    http_method_names = ['get', 'post', 'put', 'patch', 'head', 'options']

    def get_permissions(self):
        if self.action in ('list', 'retrieve'):
            return [AllowAny()]
        return [IsAdminRole()]

    def get_queryset(self):
        queryset = super().get_queryset()
        if not getattr(self.request.user, 'is_admin_role', False):
            return queryset.filter(is_active=True)
        return queryset

    def perform_create(self, serializer):
        zone = serializer.save()
        services.audit(self.request.user, 'delivery_zone.created', zone, fee=str(zone.fee))

    def perform_update(self, serializer):
        zone = serializer.save()
        services.audit(self.request.user, 'delivery_zone.updated', zone, fee=str(zone.fee))


class PickupLocationView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        location = PickupLocation.objects.filter(pk=1).first()
        if location:
            data = PickupLocationSerializer(location).data
            data['configured'] = True
            return Response(data)
        return Response({
            'id': None,
            'name': '',
            'phone': '',
            'address': '',
            'latitude': None,
            'longitude': None,
            'configured': False,
        })

    def put(self, request):
        location = PickupLocation.objects.filter(pk=1).first()
        created = location is None
        serializer = PickupLocationSerializer(instance=location, data=request.data)
        serializer.is_valid(raise_exception=True)
        location = serializer.save(updated_by=request.user)
        services.audit(
            request.user,
            'pickup_location.created' if created else 'pickup_location.updated',
            location,
        )
        data = PickupLocationSerializer(location).data
        data['configured'] = True
        return Response(data)


class DriverAvailabilityView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'driver_location'

    def post(self, request):
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'},
                            status=status.HTTP_403_FORBIDDEN)
        serializer = DriverAvailabilitySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        driver = request.user
        driver.is_available = values['available']
        driver.latitude = values.get('latitude') if driver.is_available else None
        driver.longitude = values.get('longitude') if driver.is_available else None
        driver.location_updated_at = timezone.now() if driver.is_available else None
        driver.save(update_fields=['is_available', 'latitude', 'longitude', 'location_updated_at'])
        process_dispatch()
        return Response({'available': driver.is_available})


class DriverOffersView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'driver_offers'

    def get(self, request):
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'},
                            status=status.HTTP_403_FORBIDDEN)
        process_dispatch()
        offers = DeliveryOffer.objects.filter(
            driver=request.user,
            status=DeliveryOffer.Status.OFFERED,
            expires_at__gt=timezone.now(),
        ).select_related('order__customer').order_by('offered_at')
        return Response([{
            'id': offer.pk,
            'expires_at': offer.expires_at,
            'order': {
                'id': offer.order_id,
                'amount': offer.order.amount,
                'items_description': offer.order.items_description,
                'items_photo': offer.order.items_photo.url if offer.order.items_photo else None,
                'pickup_name': offer.order.pickup_name,
                'pickup_phone': offer.order.pickup_phone,
                'pickup_address': offer.order.pickup_address,
                'pickup_latitude': offer.order.pickup_latitude,
                'pickup_longitude': offer.order.pickup_longitude,
                'customer_name': offer.order.customer.name,
                'customer_phone': offer.order.customer.phone,
                'customer_address': offer.order.customer.address,
                'dropoff_latitude': offer.order.dropoff_latitude,
                'dropoff_longitude': offer.order.dropoff_longitude,
            },
        } for offer in offers])


class DriverOpenOrdersView(APIView):
    """Liste des colis libres : le livreur disponible voit les commandes en attente et peut en prendre une."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'driver_offers'

    def get(self, request):
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'},
                            status=status.HTTP_403_FORBIDDEN)
        process_dispatch()
        driver = request.user
        driver.refresh_from_db()
        if not dispatch.driver_is_live(driver):
            return Response({'available': False, 'busy': False, 'orders': []})
        active = list(driver.missions.filter(delivery_status__in=dispatch.ACTIVE_STATUSES))
        orders = dispatch.open_orders().select_related('customer', 'delivery_zone')[:100]
        if active:  # en tournée : seulement les colis du même point d'enlèvement
            orders = [o for o in orders if dispatch.can_join_tour(driver, o, active)]
            if not orders:
                return Response({'available': True, 'busy': True, 'tour': True, 'orders': []})
        orders = sorted(orders, key=lambda order: dispatch.distance_to(driver, order))[:30]
        # Le nom et le téléphone du destinataire ne sont donnés qu'au livreur qui prend la course.
        return Response({'available': True, 'busy': False, 'tour': bool(active), 'orders': [{
            'id': order.pk,
            'amount': order.amount,
            'delivery_zone': order.delivery_zone.name if order.delivery_zone else '',
            'items_description': order.items_description,
            'items_photo': order.items_photo.url if order.items_photo else None,
            'pickup_name': order.pickup_name,
            'pickup_address': order.pickup_address,
            'pickup_latitude': order.pickup_latitude,
            'pickup_longitude': order.pickup_longitude,
            'customer_address': order.customer.address,
            'dropoff_latitude': order.dropoff_latitude,
            'dropoff_longitude': order.dropoff_longitude,
            'distance_km': round(dispatch.distance_to(driver, order), 1),
            'created_at': order.created_at,
        } for order in orders]})


class DriverTakeOrderView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'driver_offer_response'

    def post(self, request, pk):
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'},
                            status=status.HTTP_403_FORBIDDEN)
        try:
            order = dispatch.take_order(request.user, pk)
        except dispatch.TakeError as error:
            return Response({'detail': str(error)}, status=status.HTTP_409_CONFLICT)
        process_dispatch()
        return Response({'detail': f'Course #{order.pk} prise. Passez récupérer le colis.', 'order_id': order.pk})


class DriverTourView(APIView):
    """Tournée du livreur : ordre de passage conseillé, distance et itinéraire Google Maps."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from . import tour
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'}, status=status.HTTP_403_FORBIDDEN)
        request.user.refresh_from_db()
        return Response(tour.driver_tour(request.user))


class DriverTourPickupView(APIView):
    """« J'ai récupéré tous les colis » : passe d'un coup les commandes choisies à « récupérée »."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'}, status=status.HTTP_403_FORBIDDEN)
        ids = request.data.get('orders')
        if not isinstance(ids, list) or not ids or not all(isinstance(i, int) for i in ids):
            return Response({'detail': 'Liste de commandes invalide.'}, status=status.HTTP_400_BAD_REQUEST)
        with db_transaction.atomic():
            orders = list(Order.objects.select_for_update().filter(
                pk__in=ids, driver=request.user, delivery_status=Order.DeliveryStatus.ASSIGNED))
            for order in orders:
                services.add_delivery_event(order, Order.DeliveryStatus.PICKED_UP, request.user)
        return Response({'detail': f'{len(orders)} colis récupéré(s).', 'updated': [o.pk for o in orders]})


class DriverOfferResponseView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'driver_offer_response'

    def post(self, request, pk):
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'},
                            status=status.HTTP_403_FORBIDDEN)
        serializer = DriverOfferResponseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        now = timezone.now()
        with db_transaction.atomic():
            offer = DeliveryOffer.objects.select_for_update().filter(
                pk=pk, driver=request.user
            ).first()
            if not offer:
                return Response({'detail': 'Proposition introuvable.'}, status=status.HTTP_404_NOT_FOUND)
            if offer.status != DeliveryOffer.Status.OFFERED:
                return Response({'detail': 'Cette proposition a déjà été traitée.'},
                                status=status.HTTP_409_CONFLICT)
            if (offer.expires_at <= now or not request.user.is_available
                    or not request.user.location_updated_at
                    or request.user.location_updated_at < now - dispatch.LOCATION_MAX_AGE):
                offer.status = DeliveryOffer.Status.EXPIRED
                offer.responded_at = now
                offer.save(update_fields=['status', 'responded_at'])
                process_dispatch()
                return Response({'detail': 'La proposition a expiré. Une autre livraison peut être proposée.'},
                                status=status.HTTP_409_CONFLICT)
            if not serializer.validated_data['accepted']:
                offer.status = DeliveryOffer.Status.REJECTED
                offer.responded_at = now
                offer.save(update_fields=['status', 'responded_at'])
                services.audit(request.user, 'delivery.offer.rejected', offer, order=offer.order_id)
                process_dispatch()
                return Response({'detail': 'Proposition refusée.'})
            order = Order.objects.select_for_update().filter(pk=offer.order_id).first()
            if (not order or order.driver_id or order.delivery_status != Order.DeliveryStatus.CREATED
                    or not dispatch.can_join_tour(request.user, order)):
                offer.status = DeliveryOffer.Status.EXPIRED
                offer.responded_at = now
                offer.save(update_fields=['status', 'responded_at'])
                process_dispatch()
                return Response({'detail': 'La mission n’est plus disponible.'},
                                status=status.HTTP_409_CONFLICT)
            offer.status = DeliveryOffer.Status.ACCEPTED
            offer.responded_at = now
            offer.save(update_fields=['status', 'responded_at'])
            order.driver = request.user
            order.save(update_fields=['driver', 'updated_at'])
            services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, request.user)
            services.audit(request.user, 'delivery.offer.accepted', offer, order=order.pk)
        process_dispatch()
        return Response({'detail': f'Mission #{offer.order_id} acceptée.'})


class AssistantChatView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'assistant_chat'

    def post(self, request):
        serializer = AssistantChatSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        if request.user.is_authenticated and not request.user.is_admin_role:
            return Response({'detail': "L'assistant de gestion est réservé aux administrateurs."},
                            status=status.HTTP_403_FORBIDDEN)

        role = 'admin' if request.user.is_authenticated else 'client'
        context = {}
        if role == 'admin':
            active_delivery = Order.objects.filter(
                delivery_status__in=[
                    Order.DeliveryStatus.ASSIGNED,
                    Order.DeliveryStatus.PICKED_UP,
                    Order.DeliveryStatus.ON_THE_WAY,
                ]
            )
            context = {
                'summary': {
                    'orders_to_deliver': Order.objects.exclude(
                        delivery_status__in=[Order.DeliveryStatus.DELIVERED, Order.DeliveryStatus.FAILED]
                    ).count(),
                    'deliveries_in_progress': active_delivery.count(),
                    'transactions_to_check': Transaction.objects.filter(
                        status__in=[T.TO_CHECK, T.UNIDENTIFIED]
                    ).count(),
                },
                'orders': [
                    {
                        'id': order.id,
                        'amount': str(order.amount),
                        'delivery_status': order.delivery_status,
                        'payment_status': order.payment_status,
                        'driver_id': order.driver_id,
                    }
                    for order in Order.objects.order_by('-created_at')[:30]
                ],
                'drivers': [
                    {
                        'id': driver.id,
                        'name': driver.get_full_name() or driver.username,
                        'zone': driver.zone,
                        'active_missions': driver.missions.filter(
                            delivery_status__in=[
                                Order.DeliveryStatus.ASSIGNED,
                                Order.DeliveryStatus.PICKED_UP,
                                Order.DeliveryStatus.ON_THE_WAY,
                            ]
                        ).count(),
                    }
                    for driver in User.objects.filter(role=User.Role.DRIVER, is_active=True)
                ],
                'delivery_zones': [
                    {'id': zone.pk, 'name': zone.name, 'fee': str(zone.fee)}
                    for zone in DeliveryZone.objects.filter(is_active=True).order_by('name')
                ],
                'transactions_to_check_details': [
                    {
                        'id': tx.id,
                        'amount': str(tx.amount),
                        'status': tx.status,
                        'provider': tx.merchant_account.provider,
                    }
                    for tx in Transaction.objects.filter(status__in=[T.TO_CHECK, T.UNIDENTIFIED])
                    .select_related('merchant_account').order_by('-received_at')[:20]
                ],
            }
        elif data.get('order_id'):
            digits = ''.join(ch for ch in data['phone'] if ch.isdigit())
            order = Order.objects.select_related('customer').prefetch_related('events').filter(
                pk=data['order_id']
            ).first()
            actual_phone = ''.join(ch for ch in (order.customer.phone if order else '') if ch.isdigit())
            if not order or not digits or digits != actual_phone:
                return Response(
                    {'detail': 'Commande introuvable. Vérifiez le numéro et le téléphone.'},
                    status=status.HTTP_404_NOT_FOUND,
                )
            context = {
                'verified_delivery': {
                    'delivery_status': order.delivery_status,
                    'payment_status': order.payment_status,
                    'events': [
                        {'status': event.status, 'date': event.created_at.isoformat()}
                        for event in order.events.order_by('created_at')
                    ],
                }
            }

        try:
            result = assistant.answer(role=role, message=data['message'], context=context)
        except assistant.AssistantError as error:
            if role != 'admin':  # le client a toujours une réponse utile, même sans Gemini
                from . import assistant_faq
                return Response({'reply': assistant_faq.answer(data['message']),
                                 'action': {'type': 'none', 'data': {}}, 'fallback': True, 'reason': error.reason})
            return Response({'detail': str(error), 'reason': error.reason},
                            status=status.HTTP_503_SERVICE_UNAVAILABLE)

        if role != 'admin':
            result['action'] = {'type': 'none', 'data': {}}
        return Response(result)


class AssistantActionView(APIView):
    permission_classes = [IsAdminRole]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'assistant_action'

    def post(self, request):
        action_serializer = AssistantActionSerializer(data=request.data)
        action_serializer.is_valid(raise_exception=True)
        action = action_serializer.validated_data['action']
        data = action_serializer.validated_data['data']

        if action == 'create_order':
            serializer = AssistantCreateOrderSerializer(data=data)
            if not serializer.is_valid():
                return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            values = serializer.validated_data
            digits = ''.join(ch for ch in values['phone'] if ch.isdigit())
            if not digits:
                return Response({'detail': 'Un numéro de téléphone valide est obligatoire.'},
                                status=status.HTTP_400_BAD_REQUEST)
            with db_transaction.atomic():
                customer = Customer.objects.filter(phone=values['phone']).first()
                if customer and (customer.name != values['customer_name'] or customer.address != values['address']):
                    return Response(
                        {'detail': "Ce téléphone est déjà associé à un autre client. Vérifiez les informations."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if not customer:
                    customer = Customer.objects.create(
                        name=values['customer_name'],
                        phone=values['phone'],
                        address=values['address'],
                    )
                order = services.create_priced_order(
                    customer=customer,
                    items_description=values.get('items_description', ''),
                    delivery_zone=values['delivery_zone'],
                    pickup_name=values['pickup_name'],
                    pickup_phone=values['pickup_phone'],
                    pickup_address=values['pickup_address'],
                    pickup_latitude=values['pickup_latitude'],
                    pickup_longitude=values['pickup_longitude'],
                    created_by=request.user,
                )
                services.audit(request.user, 'order.created', order, amount=str(order.amount),
                               delivery_zone=order.delivery_zone.name,
                               delivery_fee=str(order.delivery_fee))
            process_dispatch()
            return Response({'detail': f'Commande #{order.pk} créée. Recherche automatique d’un livreur en cours.',
                             'order_id': order.pk},
                            status=status.HTTP_201_CREATED)

        if action == 'change_delivery_status':
            serializer = AssistantDeliveryStatusSerializer(data=data)
            if not serializer.is_valid():
                return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            values = serializer.validated_data
            order = Order.objects.filter(pk=values['order_id']).first()
            if not order:
                return Response({'detail': 'Commande introuvable.'}, status=status.HTTP_404_NOT_FOUND)
            services.add_delivery_event(
                order, values['status'], request.user, values.get('note', '')
            )
            return Response({'detail': f'Statut de la commande #{order.pk} mis à jour.'})

        serializer = AssistantMatchPaymentSerializer(data=data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        values = serializer.validated_data
        tx = Transaction.objects.filter(pk=values['transaction_id']).first()
        order = Order.objects.filter(pk=values['order_id']).first()
        if not tx or not order:
            return Response({'detail': 'Transaction ou commande introuvable.'},
                            status=status.HTTP_404_NOT_FOUND)
        try:
            services.manual_match(tx, order, request.user, values['reason'])
        except services.MatchError as error:
            return Response({'detail': str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'detail': f'Transaction rapprochée de la commande #{order.pk}.'})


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
    queryset = Order.objects.select_related('customer', 'rating').prefetch_related('events').order_by('-created_at')

    def get_permissions(self):
        if self.action == 'refuse':
            return [IsAuthenticated()]
        if self.action in ('list', 'retrieve', 'delivery_status', 'payment_claim', 'payment_link', 'receipt'):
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

    def list(self, request, *args, **kwargs):
        if request.user.is_admin_role:
            notify_overdue_pickups()
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer):
        values = serializer.validated_data
        has_pickup_coordinates = (
            values.get('pickup_latitude') is not None
            and values.get('pickup_longitude') is not None
        )
        location = PickupLocation.objects.filter(pk=1).first()
        pickup_defaults = {}
        if location and not has_pickup_coordinates:
            pickup_defaults = {
                'pickup_name': location.name,
                'pickup_phone': location.phone,
                'pickup_address': location.address,
                'pickup_latitude': location.latitude,
                'pickup_longitude': location.longitude,
            }
        elif not has_pickup_coordinates and not values.get('driver'):
            raise ValidationError({
                'pickup_location': "Configurez le point de collecte avant de créer une commande sans livreur."
            })
        order = serializer.save(created_by=self.request.user, **pickup_defaults)
        if order.driver:
            services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, self.request.user)
        services.audit(self.request.user, 'order.created', order, amount=str(order.amount))
        if not order.driver:
            process_dispatch()

    def perform_update(self, serializer):
        before = serializer.instance.driver_id
        order = serializer.save()
        if order.driver_id != before and order.driver:
            services.add_delivery_event(order, Order.DeliveryStatus.ASSIGNED, self.request.user)
        services.audit(self.request.user, 'order.updated', order)

    @action(detail=True, methods=['post'], url_path='release')
    def release(self, request, pk=None):
        order = self.get_object()
        if not dispatch.pickup_is_overdue(order):
            return Response(
                {'detail': 'La commande peut être libérée après 5 minutes sans récupération.'},
                status=status.HTTP_409_CONFLICT,
            )
        serializer = OrderReleaseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            services.release_order(order, request.user, serializer.validated_data['reason'], source='admin')
        except services.OrderActionError as error:
            return Response({'detail': str(error)}, status=status.HTTP_409_CONFLICT)
        process_dispatch()
        return Response({'detail': f'Commande #{order.pk} libérée et remise en recherche de livreur.'})

    @action(detail=True, methods=['post'], url_path='retry-notification')
    def retry_notification(self, request, pk=None):
        order = self.get_object()
        serializer = CustomerNotificationRetrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        notification = order.notifications.filter(
            pk=serializer.validated_data['notification_id']
        ).first()
        if notification is None:
            return Response({'detail': 'Notification introuvable pour cette commande.'},
                            status=status.HTTP_404_NOT_FOUND)
        try:
            retry_customer_notification(notification)
        except NotificationDeliveryError as error:
            return Response({'detail': str(error)}, status=status.HTTP_409_CONFLICT)
        notification.refresh_from_db()
        return Response(CustomerNotificationSerializer(notification).data)

    @action(detail=True, methods=['post'], url_path='refuse')
    def refuse(self, request, pk=None):
        if request.user.role != User.Role.DRIVER:
            return Response({'detail': 'Cette fonction est réservée aux livreurs.'},
                            status=status.HTTP_403_FORBIDDEN)
        order = self.get_object()
        if order.delivery_status != Order.DeliveryStatus.ASSIGNED:
            return Response(
                {'detail': 'Vous ne pouvez refuser la mission qu’avant la récupération du colis.'},
                status=status.HTTP_409_CONFLICT,
            )
        serializer = OrderReleaseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            services.release_order(order, request.user, serializer.validated_data['reason'], source='driver')
        except services.OrderActionError as error:
            return Response({'detail': str(error)}, status=status.HTTP_409_CONFLICT)
        process_dispatch()
        return Response({'detail': f'Commande #{order.pk} refusée. Elle est remise en recherche de livreur.'})

    @action(detail=True, methods=['post'], url_path='delivery-status')
    def delivery_status(self, request, pk=None):
        order = self.get_object()  # livreur : uniquement ses missions
        s = DeliveryStatusSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            services.add_delivery_event(order, s.validated_data['status'], request.user,
                                        s.validated_data.get('note', ''), s.validated_data.get('proof'))
        except services.OrderActionError as error:
            return Response({'detail': str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['get'])
    def receipt(self, request, pk=None):
        from . import pdf_documents
        order = self.get_object()
        if order.payment_status != O.CONFIRMED:
            return Response({'detail': 'Le reçu est disponible une fois le paiement confirmé.'},
                            status=status.HTTP_400_BAD_REQUEST)
        return _pdf_response(*pdf_documents.receipt_pdf(order))

    @action(detail=True, methods=['post'], url_path='payment-link')
    def payment_link(self, request, pk=None):
        """Le livreur (ou l'admin) ouvre une page de paiement Wave / Orange Money à montrer au client."""
        order = self.get_object()
        s = OnlinePaymentStartSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        by = 'admin' if request.user.is_admin_role else 'driver'
        return _start_online_payment(request, order, s.validated_data['method'], by)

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


class PushKeyView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({'public_key': push.public_key(),
                         'subscribed': request.user.push_subscriptions.count()})


class PushSubscribeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        try:
            push.subscribe(request.user, request.data, request.META.get('HTTP_USER_AGENT', ''))
        except ValueError as exc:
            return Response({'detail': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'detail': 'Alertes activées sur cet appareil.'}, status=status.HTTP_201_CREATED)

    def delete(self, request):
        push.unsubscribe(request.user, request.data.get('endpoint'))
        return Response(status=status.HTTP_204_NO_CONTENT)


class PushTestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not request.user.push_subscriptions.exists():
            return Response({'detail': 'Aucun appareil abonné.'}, status=status.HTTP_400_BAD_REQUEST)
        push.notify_users([request.user], title='Nio Far Logistic', body='Les alertes fonctionnent sur ce téléphone ✅',
                          tag='test')
        return Response({'detail': 'Alerte de test envoyée.'})


class StatsView(APIView):
    """Chiffres sur une période : ?start=AAAA-MM-JJ&end=AAAA-MM-JJ (30 derniers jours par défaut)."""
    permission_classes = [IsAdminRole]

    def get(self, request):
        from datetime import date, timedelta
        from . import stats
        today = timezone.localdate()
        try:
            end = date.fromisoformat(request.query_params.get('end') or today.isoformat())
            start = date.fromisoformat(request.query_params.get('start') or (end - timedelta(days=29)).isoformat())
        except ValueError:
            return Response({'detail': 'Dates invalides (format AAAA-MM-JJ).'}, status=status.HTTP_400_BAD_REQUEST)
        if start > end:
            start, end = end, start
        if (end - start).days > 731:
            return Response({'detail': 'Période limitée à deux ans.'}, status=status.HTTP_400_BAD_REQUEST)
        return Response(stats.compute(start, end))


class PaySettingsView(APIView):
    """Règle de rémunération des livreurs : lecture pour tous, modification par l'admin."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        rule = PaySettings.current()
        return Response({'mode': rule.mode, 'value': rule.value, 'updated_at': rule.updated_at})

    def put(self, request):
        if not request.user.is_admin_role:
            return Response({'detail': 'Réservé à l’administrateur.'}, status=status.HTTP_403_FORBIDDEN)
        s = PaySettingsSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        rule = PaySettings.current()
        rule.mode, rule.value, rule.updated_by = s.validated_data['mode'], s.validated_data['value'], request.user
        rule.save()
        changed = earnings.recompute_unpaid()
        services.audit(request.user, 'pay_settings.updated', rule, mode=rule.mode, value=str(rule.value),
                       recomputed=changed)
        return Response({'mode': rule.mode, 'value': rule.value, 'updated_at': rule.updated_at,
                         'recomputed': changed})


class EarningsView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        rule = PaySettings.current()
        return Response({
            'rule': {'mode': rule.mode, 'value': rule.value},
            'drivers': earnings.balances(),
            'payouts': [{'id': p.pk, 'driver': p.driver_id,
                         'driver_name': p.driver.get_full_name() or p.driver.username,
                         'amount': p.amount, 'method': p.method, 'note': p.note, 'paid_at': p.paid_at}
                        for p in DriverPayout.objects.select_related('driver')[:30]],
        })


class DriverEarningsDetailView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request, pk):
        driver = User.objects.filter(pk=pk, role=User.Role.DRIVER).first()
        if not driver:
            return Response({'detail': 'Livreur introuvable.'}, status=status.HTTP_404_NOT_FOUND)
        return Response(earnings.driver_summary(driver))


class PayoutView(APIView):
    permission_classes = [IsAdminRole]

    def post(self, request):
        s = PayoutSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            payout = earnings.pay_driver(s.validated_data['driver'], by=request.user,
                                         method=s.validated_data['method'], note=s.validated_data['note'])
        except earnings.PayoutError as exc:
            return Response({'detail': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        services.audit(request.user, 'driver.payout', payout, driver=payout.driver_id, amount=str(payout.amount))
        return Response({'id': payout.pk, 'amount': payout.amount, 'paid_at': payout.paid_at},
                        status=status.HTTP_201_CREATED)


class MyEarningsView(APIView):
    """Le livreur consulte ses gains et ses versements."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(earnings.driver_summary(request.user))


class DashboardView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        notify_overdue_pickups()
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
            'notifications_failed': CustomerNotification.objects.filter(
                status=CustomerNotification.Status.FAILED
            ).count(),
        })
