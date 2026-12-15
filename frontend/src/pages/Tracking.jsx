import { useEffect, useState } from 'react';
import { ArrowLeft, Search, Truck, PackageCheck, ShieldCheck, RefreshCw, MapPin, XCircle, MessageSquareText, Phone } from 'lucide-react';
import { api } from '../api';
import { Badge, ErrorNote, Field, LABELS, Rail, dateTime } from '../ui';
import TrackingMap from '../TrackingMap';

const FEEDBACK_CATEGORIES = [
  ['pickup_delay', 'Récupération trop longue'],
  ['driver_behavior', 'Comportement du livreur'],
  ['other', 'Autre'],
];

const defaultFeedback = (status) => (['created', 'assigned'].includes(status) ? 'pickup_delay' : 'other');

const elapsed = (from, now) => {
  const seconds = Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000));
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
};

export default function Tracking({ onBack }) {
  const [credentials, setCredentials] = useState({ order_id: new URLSearchParams(location.search).get('suivi') || '', phone: '' });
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

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!order?.live_token || ['delivered', 'failed', 'cancelled'].includes(order.delivery_status)) return undefined;
    const timer = setInterval(async () => {
      try {
        const latest = await api('/tracking/live/', { method: 'POST', body: { token: order.live_token } });
        setOrder(latest);
        setUpdateError('');
      } catch (x) { setUpdateError(x.message); }
    }, 60000);
    return () => clearInterval(timer);
  }, [order?.id, order?.live_token, order?.delivery_status]);

  const track = async () => {
    setBusy(true);
    setErr('');
    setUpdateError('');
    try {
      const result = await api('/tracking/', { method: 'POST', body: { ...credentials, order_id: Number(credentials.order_id) } });
      setOrder((previous) => {
        if (!previous || previous.id !== result.id) setFeedbackCategory(defaultFeedback(result.delivery_status));
        return result;
      });
    } catch (x) { setErr(x.message || 'Commande introuvable. Vérifiez vos informations.'); }
    finally { setBusy(false); }
  };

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
    <main className="tracking-page">
      <header className="tracking-header">
        <a className="brand tracking-brand" href="#" onClick={(e) => { e.preventDefault(); onBack(); }}><span className="brand-mark"><Truck size={22} /></span><span>Noo Faar <b>Logistique</b></span></a>
        <button className="tracking-back" onClick={onBack}><ArrowLeft size={16} />Accueil</button>
      </header>
      <section className="tracking-layout">
        <div className="tracking-intro"><span className="login-eyebrow"><span />SUIVI DE LIVRAISON</span><h1>Votre colis,<br /><span>en route vers vous.</span></h1><p>Consultez les dernières étapes de votre livraison en toute simplicité.</p><div className="tracking-assurance"><ShieldCheck size={17} /><span>Vos informations servent uniquement à retrouver votre commande.</span></div></div>
        <div className="tracking-card">
          <div className="tracking-card-head"><span className="tracking-icon"><Search size={19} /></span><div><h2>Suivre un colis</h2><p>Renseignez les informations de votre commande.</p></div></div>
          <form className="tracking-form" onSubmit={submit}>
            <Field label="Numéro de commande"><input type="number" min="1" required inputMode="numeric" placeholder="Ex. 1042" value={credentials.order_id} onChange={(e) => setCredentials({ ...credentials, order_id: e.target.value })} /></Field>
            <Field label="Téléphone du destinataire" hint="Le numéro de la personne qui reçoit le colis."><input type="tel" required inputMode="tel" autoComplete="tel" placeholder="77 123 45 67" value={credentials.phone} onChange={(e) => setCredentials({ ...credentials, phone: e.target.value })} /></Field>
            <ErrorNote>{err}</ErrorNote>
            <button className="btn primary big" disabled={busy}>{busy ? 'Recherche…' : <><Search size={17} />Rechercher ma commande</>}</button>
          </form>
          {order && <section className="tracking-result" aria-live="polite">
            <div className="tracking-result-head"><div><small>COMMANDE</small><h3>#{order.id}</h3></div><Badge s={order.delivery_status}>{LABELS[order.delivery_status] || order.delivery_status}</Badge></div>
            {(order.items_description || order.items_photo) && <div className="tracking-package"><PackageCheck size={18} /><span>{order.items_description || 'Votre colis'}</span>{order.items_photo && <a className="tracking-package-photo" href={order.items_photo} target="_blank" rel="noreferrer"><img src={order.items_photo} alt="Photo du colis" /></a>}</div>}
            <Rail status={order.delivery_status} />
            {(order.driver_name || order.driver_phone) && <div className="tracking-driver"><Truck size={18} /><div><small>VOTRE LIVREUR</small><b>{order.driver_name || 'Livreur'}</b></div>{order.driver_phone && <a className="btn primary small" href={'tel:' + order.driver_phone}><Phone size={15} />Appeler le livreur</a>}</div>}
            <div className="tracking-payment"><span>Paiement</span><Badge s={order.payment_status}>{LABELS[order.payment_status] || order.payment_status}</Badge></div>
            {order.events?.length > 0 && <ol className="tracking-events">{order.events.map((event, index) => <li key={`${event.status}-${event.created_at}-${index}`}><span className="tracking-event-dot" /><div><b>{LABELS[event.status] || event.status}</b><time>{dateTime(event.created_at)}</time>{event.note && <small>{event.note}</small>}{event.proof && <a className="tracking-proof" href={event.proof} target="_blank" rel="noreferrer"><img src={event.proof} alt="Photo de remise du colis" /><span>Photo de remise</span></a>}</div></li>)}</ol>}
            {order.delivery_status === 'created' && <p className="tracking-wait">Votre commande est enregistrée. La livraison sera mise à jour dès son attribution.</p>}
            {order.delivery_status === 'assigned' && order.pickup_assigned_at && <p className="tracking-wait"><MapPin size={16} />Temps d’attente avant récupération : <b>{elapsed(order.pickup_assigned_at, now)}</b></p>}
            <section className="tracking-live-map">
              <div className="tracking-live-map-head">
                <div><h4>Position de la commande</h4><small>{order.driver_location_updated_at ? `Position livreur mise à jour à ${new Date(order.driver_location_updated_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : 'La position du livreur apparaîtra dès que son GPS sera disponible.'}</small></div>
                <button className="btn ghost small" type="button" onClick={refreshLive} disabled={busy || refreshing}><RefreshCw size={15} />{refreshing ? 'Actualisation…' : 'Actualiser'}</button>
              </div>
              <TrackingMap order={order} />
              <div className="tracking-map-legend"><span className="pickup">Enlèvement</span><span className="destination">Destination</span><span className="driver">Livreur</span></div>
            </section>
            <ErrorNote>{updateError}</ErrorNote>
            {order.can_cancel && <form className="tracking-action-form" onSubmit={cancel}>
              <h4><XCircle size={17} />Annuler cette commande</h4>
              <p className="muted">L’annulation est possible avant la récupération du colis. Elle ne déclenche pas automatiquement un remboursement éventuel.</p>
              <Field label="Motif de l’annulation"><textarea required maxLength={500} rows={2} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} /></Field>
              <button className="btn danger" disabled={cancelBusy}>{cancelBusy ? 'Annulation…' : 'Annuler la commande'}</button>
            </form>}
            <form className="tracking-action-form" onSubmit={sendFeedback}>
              <h4><MessageSquareText size={17} />Votre avis ou signalement</h4>
              <Field label="Motif">
                <select required value={feedbackCategory} onChange={(e) => setFeedbackCategory(e.target.value)}>
                  {FEEDBACK_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
              <Field label="Précisions (facultatif)"><textarea maxLength={1000} rows={2} value={feedbackMessage} onChange={(e) => setFeedbackMessage(e.target.value)} /></Field>
              <button className="btn primary" disabled={feedbackBusy}>{feedbackBusy ? 'Envoi…' : 'Envoyer mon retour'}</button>
              {(order.feedbacks || []).length > 0 && <ul className="tracking-feedback-list">{order.feedbacks.map((feedback) => <li key={feedback.id}><b>{feedback.category_label}</b>{feedback.message && <span>{feedback.message}</span>}<time>{dateTime(feedback.created_at)}</time></li>)}</ul>}
            </form>
          </section>}
        </div>
      </section>
      <footer className="tracking-footer">Noo Faar Logistique <span>·</span> Sénégal</footer>
    </main>
  );
}
