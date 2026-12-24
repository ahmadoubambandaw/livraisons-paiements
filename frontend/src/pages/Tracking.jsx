import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Search, Truck, PackageCheck, ShieldCheck, RefreshCw, MapPin, XCircle, MessageSquareText, Phone, MessageCircle, Navigation, Wallet, CheckCircle2, FileDown, Clock, Star, ChevronLeft, ChevronRight } from 'lucide-react';
import { api, apiUrl } from '../api';
import { Badge, ErrorNote, Field, LABELS, Panel, Rail, RouteLink, dateTime, money } from '../ui';
import TrackingMap from '../TrackingMap';
import { distanceKm } from '../zones';
import { rememberTracking, rememberedTracking } from '../trackingSession';
import { StarsInput } from '../Stars';

const FINAL = ['delivered', 'failed', 'cancelled'];
const whatsapp = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  return 'https://wa.me/' + (digits.length === 9 ? '221' + digits : digits);
};

/* Distance et temps estimé entre le livreur et sa prochaine étape (enlèvement, puis destination). */
function driverEta(order) {
  if (order.driver_latitude == null || order.driver_longitude == null) return null;
  const toPickup = order.delivery_status === 'assigned';
  const lat = toPickup ? order.pickup_latitude : order.dropoff_latitude;
  const lng = toPickup ? order.pickup_longitude : order.dropoff_longitude;
  if (lat == null || lng == null) return null;
  const km = distanceKm(order.driver_latitude, order.driver_longitude, lat, lng) * 1.3; // détours des rues
  return { km, minutes: Math.max(2, Math.round((km / 18) * 60)), target: toPickup ? 'du point d’enlèvement' : 'de chez vous' };
}

function DriverCard({ order }) {
  const eta = driverEta(order);
  return (
    <div className="driver-card" aria-live="polite">
      <div className="driver-card-head">
        {order.driver_photo
          ? <img className="driver-card-photo" src={order.driver_photo} alt={'Photo de ' + (order.driver_name || 'votre livreur')} />
          : <span className="driver-card-photo placeholder"><Truck size={26} /></span>}
        <div>
          <small>VOTRE LIVREUR</small>
          <b>{order.driver_name || 'Livreur'}</b>
          {order.driver_vehicle && <span className="driver-card-plate">{order.driver_vehicle}</span>}
          {order.driver_zone && <span className="muted">Secteur : {order.driver_zone}</span>}
        </div>
      </div>
      {eta && <p className="driver-card-eta"><Navigation size={16} />À environ <b>{eta.km < 1 ? Math.round(eta.km * 1000) + ' m' : eta.km.toFixed(1) + ' km'}</b> {eta.target} · <b>~{eta.minutes} min</b></p>}
      {order.driver_phone && <div className="driver-card-actions">
        <a className="btn primary" href={'tel:' + order.driver_phone}><Phone size={16} />Appeler</a>
        <a className="btn ghost" href={whatsapp(order.driver_phone)} target="_blank" rel="noreferrer"><MessageCircle size={16} />WhatsApp</a>
      </div>}
    </div>
  );
}

const FEEDBACK_CATEGORIES = [
  ['pickup_delay', 'Récupération trop longue'],
  ['driver_behavior', 'Comportement du livreur'],
  ['other', 'Autre'],
];

/* Paiement Wave / Orange Money via PayTech. La commande n'est marquée payée qu'à réception de la confirmation PayTech. */
function PayCard({ order, credentials }) {
  const returned = new URLSearchParams(location.search).get('paiement');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  if (order.payment_status === 'confirmed') {
    return <div className="pay-card paid"><CheckCircle2 size={22} /><div><b>Livraison payée</b><span className="muted">Merci ! Votre paiement de {money(order.amount)} est bien reçu.</span></div></div>;
  }
  if (!order.can_pay_online) return null;
  const pay = async (method) => {
    setBusy(method); setError('');
    try {
      const result = await api('/public/orders/pay/', { method: 'POST', body: { order_id: Number(credentials.order_id), phone: credentials.phone, method } });
      location.assign(result.checkout_url);
    } catch (x) { setError(x.message); setBusy(''); }
  };
  return (
    <div className="pay-card">
      <Wallet size={22} />
      <div>
        <b>Payer la livraison : {money(order.amount)}</b>
        {returned === 'ok'
          ? <span className="muted" role="status">Paiement envoyé. La confirmation arrive en quelques secondes : cette page se met à jour toute seule.</span>
          : returned === 'annule'
            ? <span className="muted" role="status">Le paiement a été annulé. Vous pouvez réessayer ou payer à la livraison.</span>
            : <span className="muted">{order.payment_choice === 'online' ? 'Finalisez votre paiement pour confirmer la commande.' : 'Vous pouvez payer dès maintenant, ou au livreur à la remise du colis.'}</span>}
        <div className="pay-buttons">
          <button type="button" className="pay-btn wave" disabled={Boolean(busy)} onClick={() => pay('wave')}>{busy === 'wave' ? 'Ouverture…' : 'Payer avec Wave'}</button>
          <button type="button" className="pay-btn om" disabled={Boolean(busy)} onClick={() => pay('orange_money')}>{busy === 'orange_money' ? 'Ouverture…' : 'Payer avec Orange Money'}</button>
        </div>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </div>
  );
}

/* Note du livreur, une fois le colis livré. */
function RatingCard({ order, credentials, onSaved }) {
  const [stars, setStars] = useState(order.rating?.stars || 0);
  const [comment, setComment] = useState(order.rating?.comment || '');
  const [editing, setEditing] = useState(!order.rating);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [thanks, setThanks] = useState('');
  if (!order.can_rate) return null;
  const save = async (e) => {
    e.preventDefault();
    if (!stars) { setError('Choisissez une note de 1 à 5 étoiles.'); return; }
    setBusy(true); setError('');
    try {
      const r = await api('/tracking/rate/', { method: 'POST', body: { order_id: Number(credentials.order_id), phone: credentials.phone, stars, comment } });
      setThanks(r.detail); setEditing(false); onSaved();
    } catch (x) { setError(x.message); } finally { setBusy(false); }
  };
  if (!editing) {
    return (
      <div className="rating-card done">
        <b>{thanks || 'Merci pour votre note !'}</b>
        <span className="rating-stars-static" aria-label={`${stars} sur 5`}>{'★'.repeat(stars)}<span>{'★'.repeat(5 - stars)}</span></span>
        {comment && <span className="muted">« {comment} »</span>}
        <button type="button" className="btn link" onClick={() => setEditing(true)}>Modifier ma note</button>
      </div>
    );
  }
  return (
    <form className="rating-card" onSubmit={save}>
      <b>Comment s’est passée votre livraison{order.rated_driver_name ? ` avec ${order.rated_driver_name}` : ''} ?</b>
      <StarsInput value={stars} onChange={setStars} />
      <Field label="Un mot pour l’équipe (facultatif)"><textarea maxLength={500} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Ponctualité, amabilité, état du colis…" /></Field>
      <ErrorNote>{error}</ErrorNote>
      <button className="btn primary" disabled={busy}>{busy ? 'Envoi…' : 'Envoyer ma note'}</button>
    </form>
  );
}

const defaultFeedback = (status) => (['created', 'assigned'].includes(status) ? 'pickup_delay' : 'other');

const elapsed = (from, now) => {
  const seconds = Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000));
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
};

export default function Tracking({ onBack }) {
  const [credentials, setCredentials] = useState(() => {
    const orderId = new URLSearchParams(location.search).get('suivi') || '';
    return { order_id: orderId, phone: rememberedTracking(orderId)?.phone || '' };
  });
  const previousStatus = useRef(null);
  const [order, setOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState('');
  const [updateError, setUpdateError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [feedbackCategory, setFeedbackCategory] = useState('pickup_delay');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const awaitingPayment = new URLSearchParams(location.search).get('paiement') === 'ok' && order?.payment_status !== 'confirmed';
    if (!order?.live_token || (FINAL.includes(order.delivery_status) && !awaitingPayment)) return undefined;
    const timer = setInterval(async () => {
      try {
        const latest = await api('/tracking/live/', { method: 'POST', body: { token: order.live_token } });
        setOrder(latest);
        setUpdateError('');
      } catch (x) { setUpdateError(x.message); }
    }, new URLSearchParams(location.search).get('paiement') === 'ok' && order.payment_status !== 'confirmed' ? 5000 : 15000);
    return () => clearInterval(timer);
  }, [order?.id, order?.live_token, order?.delivery_status, order?.payment_status]);

  const track = async () => {
    setBusy(true);
    setErr('');
    setUpdateError('');
    try {
      const result = await api('/tracking/', { method: 'POST', body: { ...credentials, order_id: Number(credentials.order_id) } });
      rememberTracking(result.id, credentials.phone);
      setOrder((previous) => {
        if (!previous || previous.id !== result.id) setFeedbackCategory(defaultFeedback(result.delivery_status));
        return result;
      });
    } catch (x) { setErr(x.message || 'Commande introuvable. Vérifiez vos informations.'); }
    finally { setBusy(false); }
  };

  // Ouverture depuis la commande : on affiche le suivi tout de suite, sans ressaisie.
  useEffect(() => {
    if (credentials.order_id && credentials.phone) track();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Le livreur vient d'accepter : on le signale (titre de l'onglet, vibration).
  useEffect(() => {
    if (!order) return;
    if (previousStatus.current === 'created' && order.delivery_status === 'assigned') {
      document.title = '🛵 Livreur en route — Nio Far';
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    }
    previousStatus.current = order.delivery_status;
  }, [order?.delivery_status]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshLive = async () => {
    if (!order?.live_token) {
      await track();
      return;
    }
    setRefreshing(true);
    setUpdateError('');
    try {
      setOrder(await api('/tracking/live/', { method: 'POST', body: { token: order.live_token } }));
    } catch (x) { setUpdateError(x.message); }
    finally { setRefreshing(false); }
  };

  const submit = async (e) => {
    e.preventDefault();
    setOrder(null);
    await track();
  };

  const cancel = async (e) => {
    e.preventDefault();
    setCancelBusy(true);
    setUpdateError('');
    try {
      await api('/tracking/cancel/', {
        method: 'POST',
        body: { ...credentials, order_id: Number(credentials.order_id), reason: cancelReason },
      });
      setCancelReason('');
      await track();
    } catch (x) { setUpdateError(x.message); }
    finally { setCancelBusy(false); }
  };

  const sendFeedback = async (e) => {
    e.preventDefault();
    setFeedbackBusy(true);
    setUpdateError('');
    try {
      await api('/tracking/feedback/', {
        method: 'POST',
        body: {
          ...credentials,
          order_id: Number(credentials.order_id),
          category: feedbackCategory,
          message: feedbackMessage,
        },
      });
      setFeedbackMessage('');
      await track();
    } catch (x) { setUpdateError(x.message); }
    finally { setFeedbackBusy(false); }
  };
  return (
    <main className="tracking-page tracking-page-map">
      <header className="tracking-header">
        <a className="brand tracking-brand" href="#" onClick={(e) => { e.preventDefault(); onBack(); }}><span className="brand-mark"><Truck size={22} /></span><span>Nio Far <b>Logistic</b></span></a>
        <button className="tracking-back" onClick={onBack}><ArrowLeft size={16} />Accueil</button>
      </header>
      <section className="tracking-map-layout">
        <div className="tracking-map-stage">
          <TrackingMap order={order || {}} />
          {order && (
            <button type="button" className="tracking-map-refresh" onClick={refreshLive} disabled={busy || refreshing}>
              <RefreshCw size={15} />{refreshing ? 'Actualisation…' : 'Actualiser'}
            </button>
          )}
          <div className="tracking-map-legend"><span className="pickup">Enlèvement</span><span className="destination">Destination</span><span className="driver">Livreur</span></div>
          {order && <p className="tracking-map-updated">{order.driver_location_updated_at ? `Position livreur mise à jour à ${new Date(order.driver_location_updated_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : 'La position du livreur apparaîtra dès que son GPS sera disponible.'}</p>}
          {!sidebarOpen && (
            <button type="button" className="tracking-sidebar-reveal" onClick={() => setSidebarOpen(true)}>
              <ChevronLeft size={16} />Suivi
            </button>
          )}
        </div>

        {sidebarOpen && <aside className="tracking-sidebar">
          <button type="button" className="tracking-sidebar-hide" onClick={() => setSidebarOpen(false)}>
            <ChevronRight size={15} />Masquer
          </button>

          <Panel icon={Search} title="Suivre un colis" defaultOpen={!order}>
            <form className="tracking-form" onSubmit={submit}>
              <Field label="Numéro de commande"><input type="number" min="1" required inputMode="numeric" placeholder="Ex. 1042" value={credentials.order_id} onChange={(e) => setCredentials({ ...credentials, order_id: e.target.value })} /></Field>
              <Field label="Téléphone du destinataire" hint="Le numéro de la personne qui reçoit le colis."><input type="tel" required inputMode="tel" autoComplete="tel" placeholder="77 123 45 67" value={credentials.phone} onChange={(e) => setCredentials({ ...credentials, phone: e.target.value })} /></Field>
              <ErrorNote>{err}</ErrorNote>
              <button className="btn primary big" disabled={busy}>{busy ? 'Recherche…' : <><Search size={17} />Rechercher ma commande</>}</button>
            </form>
            {!order && <div className="tracking-assurance"><ShieldCheck size={17} /><span>Vos informations servent uniquement à retrouver votre commande.</span></div>}
          </Panel>

          {order && <>
            <Panel icon={PackageCheck} title={'Commande #' + order.id}>
              <Badge s={order.delivery_status}>{LABELS[order.delivery_status] || order.delivery_status}</Badge>
              {(order.items_description || order.items_photo) && <div className="tracking-package"><PackageCheck size={18} /><span>{order.items_description || 'Votre colis'}</span>{order.items_photo && <a className="tracking-package-photo" href={order.items_photo} target="_blank" rel="noreferrer"><img src={order.items_photo} alt="Photo du colis" /></a>}</div>}
              <Rail status={order.delivery_status} />
              {order.delivery_status === 'assigned' && order.pickup_assigned_at && <p className="tracking-wait"><MapPin size={16} />Temps d’attente avant récupération : <b>{elapsed(order.pickup_assigned_at, now)}</b></p>}
              <RouteLink originLatitude={order.pickup_latitude} originLongitude={order.pickup_longitude}
                destLatitude={order.dropoff_latitude} destLongitude={order.dropoff_longitude}>Itinéraire complet de la livraison</RouteLink>
              <ErrorNote>{updateError}</ErrorNote>
            </Panel>

            <Panel icon={Truck} title="Livreur">
              {order.delivery_status === 'created' && <div className="driver-card searching"><span className="driver-card-photo placeholder"><Search size={24} /></span><div><b>Recherche d’un livreur…</b><span className="muted">Cette page se met à jour toute seule : la fiche du livreur s’affichera ici dès qu’il acceptera.</span></div></div>}
              {(order.driver_name || order.driver_phone) && <DriverCard order={order} />}
            </Panel>

            <Panel icon={Wallet} title="Paiement">
              <div className="tracking-payment"><span>Statut</span><Badge s={order.payment_status}>{LABELS[order.payment_status] || order.payment_status}</Badge></div>
              <PayCard order={order} credentials={credentials} />
              {order.receipt_available && order.live_token && <a className="btn ghost receipt-link" href={apiUrl('/tracking/receipt/?token=' + encodeURIComponent(order.live_token))} download><FileDown size={17} />Télécharger mon reçu (PDF)</a>}
            </Panel>

            {order.events?.length > 0 && <Panel icon={Clock} title="Étapes" defaultOpen={false}>
              <ol className="tracking-events">{order.events.map((event, index) => <li key={`${event.status}-${event.created_at}-${index}`}><span className="tracking-event-dot" /><div><b>{LABELS[event.status] || event.status}</b><time>{dateTime(event.created_at)}</time>{event.note && <small>{event.note}</small>}{event.proof && <a className="tracking-proof" href={event.proof} target="_blank" rel="noreferrer"><img src={event.proof} alt="Photo de remise du colis" /><span>Photo de remise</span></a>}</div></li>)}</ol>
            </Panel>}

            {order.can_rate && <Panel icon={Star} title="Votre avis" defaultOpen={!order.rating}>
              <RatingCard key={order.id} order={order} credentials={credentials} onSaved={() => null} />
            </Panel>}

            {order.can_cancel && <Panel icon={XCircle} title="Annuler cette commande" defaultOpen={false}>
              <form className="tracking-action-form" onSubmit={cancel}>
                <p className="muted">L’annulation est possible avant la récupération du colis. Elle ne déclenche pas automatiquement un remboursement éventuel.</p>
                <Field label="Motif de l’annulation"><textarea required maxLength={500} rows={2} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} /></Field>
                <button className="btn danger" disabled={cancelBusy}>{cancelBusy ? 'Annulation…' : 'Annuler la commande'}</button>
              </form>
            </Panel>}

            <Panel icon={MessageSquareText} title="Avis ou signalement" defaultOpen={false}>
              <form className="tracking-action-form" onSubmit={sendFeedback}>
                <Field label="Motif">
                  <select required value={feedbackCategory} onChange={(e) => setFeedbackCategory(e.target.value)}>
                    {FEEDBACK_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </Field>
                <Field label="Précisions (facultatif)"><textarea maxLength={1000} rows={2} value={feedbackMessage} onChange={(e) => setFeedbackMessage(e.target.value)} /></Field>
                <button className="btn primary" disabled={feedbackBusy}>{feedbackBusy ? 'Envoi…' : 'Envoyer mon retour'}</button>
              </form>
              {(order.feedbacks || []).length > 0 && <ul className="tracking-feedback-list">{order.feedbacks.map((feedback) => <li key={feedback.id}><b>{feedback.category_label}</b>{feedback.message && <span>{feedback.message}</span>}<time>{dateTime(feedback.created_at)}</time></li>)}</ul>}
            </Panel>
          </>}
        </aside>}
      </section>
      <footer className="tracking-footer">Nio Far Logistic <span>·</span> Sénégal</footer>
    </main>
  );
}
