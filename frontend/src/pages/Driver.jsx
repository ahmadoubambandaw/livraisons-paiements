import { useEffect, useRef, useState } from 'react';
import { Phone, MapPin, QrCode, Camera, X, BellRing, PackageX, RefreshCw, Bike, CheckCircle2, Wallet, PackageCheck, Navigation } from 'lucide-react';
import QRCode from 'qrcode';
import AppAlerts from '../AppAlerts';
import { api } from '../api';
import { BrandWatermark, useLoad, useToast, money, Drawer, Field, Empty, Skeleton, ErrorNote, Provider, Avatar, Steps, Tag, LABELS, MapLink, mapsUrl, directionsUrl } from '../ui';

const NEXT = { assigned: ['picked_up', "J'ai récupéré le colis"], picked_up: ['on_the_way', 'Je pars livrer'], on_the_way: ['delivered', 'Colis remis au client'] };

function QrScreen({ accounts, onClose }) {
  const active = (accounts || []).filter((a) => a.qr_image);
  const [i, setI] = useState(0);
  const a = active[i];
  return (
    <div className="qr-screen" role="dialog" aria-modal="true" aria-label="QR code de paiement">
      <button className="icon close" onClick={onClose} aria-label="Fermer"><X size={26} /></button>
      {!a ? <p>Aucun QR code configuré. Prévenez l'administrateur.</p> : (<>
        <Provider p={a.provider} /><h2>{a.label}</h2>
        <img src={a.qr_image} alt={'QR code ' + a.label} />
        <p>Le client scanne ce code avec son application et paie directement l'entreprise.</p>
        {active.length > 1 && <div className="seg">{active.map((x, k) => <button key={x.id} className={k === i ? 'on' : ''} onClick={() => setI(k)}>{x.provider === 'wave' ? 'Wave' : 'Orange Money'}</button>)}</div>}
      </>)}
    </div>
  );
}

/* QR de paiement PayTech propre à la commande : le client le scanne, paie avec Wave ou Orange Money,
   et la mission passe toute seule à « payée » dès que PayTech confirme. */
function PayLinkScreen({ order, onClose, onPaid }) {
  const [method, setMethod] = useState('wave');
  const [link, setLink] = useState(null);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [paid, setPaid] = useState(order.payment_status === 'confirmed');
  useEffect(() => {
    let stop = false;
    setLink(null); setImage(''); setError('');
    api(`/orders/${order.id}/payment-link/`, { method: 'POST', body: { method } })
      .then(async (r) => { if (stop) return; setLink(r); setImage(await QRCode.toDataURL(r.checkout_url, { width: 560, margin: 1 })); })
      .catch((x) => !stop && setError(x.message));
    return () => { stop = true; };
  }, [order.id, method]);
  useEffect(() => {
    if (paid) return undefined;
    const timer = setInterval(async () => {
      try {
        const latest = await api(`/orders/${order.id}/`);
        if (latest.payment_status === 'confirmed') { setPaid(true); onPaid(); if (navigator.vibrate) navigator.vibrate([150, 80, 150]); }
      } catch { /* on réessaie au prochain tour */ }
    }, 4000);
    return () => clearInterval(timer);
  }, [order.id, paid]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="qr-screen" role="dialog" aria-modal="true" aria-label="Paiement de la livraison">
      <button className="icon close" onClick={onClose} aria-label="Fermer"><X size={26} /></button>
      {paid ? (<div className="pay-done"><CheckCircle2 size={64} /><h2>Paiement reçu</h2><p>Commande #{order.id} · {money(order.amount)}. Vous pouvez remettre le colis.</p><button className="btn primary big" onClick={onClose}>Continuer</button></div>) : (<>
        <div className="seg">{[['wave', 'Wave'], ['orange_money', 'Orange Money']].map(([v, l]) => <button key={v} className={method === v ? 'on' : ''} onClick={() => setMethod(v)}>{l}</button>)}</div>
        <h2>{money(order.amount)}</h2>
        {error ? <p>{error}</p> : !image ? <p>Préparation du QR code…</p> : <img src={image} alt={'QR code de paiement ' + (method === 'wave' ? 'Wave' : 'Orange Money')} />}
        <p>Le client scanne ce code avec l'appareil photo de son téléphone, puis paie avec {method === 'wave' ? 'Wave' : 'Orange Money'}. Cet écran se met à jour dès que le paiement est confirmé.</p>
        {link && <a className="btn ghost" href={link.checkout_url} target="_blank" rel="noreferrer">Ouvrir la page de paiement</a>}
      </>)}
    </div>
  );
}

/* Tournée : ordre de passage conseillé quand le livreur a plusieurs colis. */
function TourCard({ tour, onPicked }) {
  const [busy, setBusy] = useState(null);
  const toast = useToast();
  if (!tour || tour.count < 2) return null;
  const pickAll = async (stop) => {
    setBusy(stop.step);
    try {
      const r = await api('/driver/tour/picked-up/', { method: 'POST', body: { orders: stop.orders } });
      toast(r.detail); onPicked();
    } catch (x) { toast(x.message, 'warn'); } finally { setBusy(null); }
  };
  return (
    <section className="tour-card" aria-label="Ma tournée">
      <div className="tour-head">
        <div><small>MA TOURNÉE</small><b>{tour.count} colis · {String(tour.total_km).replace('.', ',')} km · ≈ {tour.eta_minutes} min</b></div>
        {tour.maps_url && <a className="btn primary small" href={tour.maps_url} target="_blank" rel="noreferrer"><Navigation size={16} />Itinéraire complet</a>}
      </div>
      <ol className="tour-stops">
        {tour.stops.map((s) => (
          <li key={s.step} className={s.kind}>
            <span className="tour-num">{s.step}</span>
            <div>
              <b>{s.kind === 'pickup' ? `Récupérer ${s.orders.length > 1 ? s.orders.length + ' colis' : 'le colis'}` : 'Livrer'} · {s.label}</b>
              <span>{s.address}</span>
              <small>{s.orders.map((id) => '#' + id).join(' ')}{s.leg_km != null && ` · ${String(s.leg_km).replace('.', ',')} km`}{s.phone && <> · <a href={'tel:' + s.phone}>{s.phone}</a></>}</small>
              {s.kind === 'pickup' && <button className="btn small ghost" disabled={busy !== null} onClick={() => pickAll(s)}><PackageCheck size={15} />{busy === s.step ? 'Envoi…' : `J’ai récupéré ${s.orders.length > 1 ? 'les ' + s.orders.length + ' colis' : 'le colis'}`}</button>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* Gains du livreur : solde à recevoir, totaux et versements reçus. */
function MyEarnings({ data }) {
  if (!data) return <Skeleton rows={2} />;
  const rule = data.rule.mode === 'fixed' ? `${money(data.rule.value)} par course livrée` : `${data.rule.value} % du tarif de livraison`;
  return (
    <section className="my-earnings" aria-label="Mes gains">
      <div className="my-earnings-main"><small>À RECEVOIR</small><b>{money(data.balance)}</b><span>Rémunération : {rule}</span></div>
      <div className="my-earnings-grid">
        <div><b>{money(data.today)}</b><span>Aujourd'hui</span></div>
        <div><b>{money(data.week)}</b><span>Cette semaine</span></div>
        <div><b>{money(data.month)}</b><span>Ce mois · {data.deliveries_month} course(s)</span></div>
      </div>
      {data.rating?.count > 0 && <div className="my-rating">
        <span>Votre note client : <b>★ {String(data.rating.average).replace('.', ',')} / 5</b> ({data.rating.count} avis)</span>
        {data.rating.recent.filter((r) => r.comment).slice(0, 3).map((r) => <small key={r.order}>{'★'.repeat(r.stars)} « {r.comment} »</small>)}
      </div>}
      {data.payouts.length > 0 && <p className="my-earnings-last">Dernier versement reçu : <b>{money(data.payouts[0].amount)}</b> le {new Date(data.payouts[0].paid_at).toLocaleDateString('fr-FR')}</p>}
    </section>
  );
}

function StepSheet({ mode, order, onClose, done }) {
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  if (!mode) return null;
  const cfg = {
    delivered: ['Confirmer la remise', 'Colis remis', 'Annotation de fin de livraison (facultatif)', false],
    failed: ['Signaler un échec', "Signaler l'échec", 'Que s\'est-il passé ?', true],
    claim: ['Le client dit avoir payé', 'Envoyer le signalement', 'Précision (facultatif), par ex. « payé par Wave à 14h »', false],
  }[mode];
  const submit = async (e) => {
    e.preventDefault();
    if (mode === 'delivered' && !file) { setErr("Prenez une photo du colis remis à l'adresse de livraison."); return; }
    setBusy(true); setErr('');
    try {
      if (mode === 'claim') {
        await api(`/orders/${order.id}/payment-claim/`, { method: 'POST', body: { note } });
        toast("Signalement envoyé. L'administrateur va vérifier le paiement.");
      } else {
        const fd = new FormData(); fd.append('status', mode); fd.append('note', note); if (file) fd.append('proof', file);
        await api(`/orders/${order.id}/delivery-status/`, { method: 'POST', body: fd });
        toast(mode === 'delivered' ? `Commande #${order.id} livrée` : 'Échec signalé', mode === 'delivered' ? 'ok' : 'warn');
      }
      done(); onClose();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <Drawer open onClose={onClose} title={cfg[0]}
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className={'btn ' + (mode === 'failed' ? 'danger' : 'primary')} form="step" disabled={busy}>{cfg[1]}</button></>}>
      <form id="step" className="form" onSubmit={submit}>
        {mode === 'delivered' && order.payment_status !== 'confirmed' && <p className="notice check">Le paiement n'est pas encore confirmé. Si le client n'a pas payé, montrez-lui le QR code avant de remettre le colis.</p>}
        {mode === 'claim' && <p className="notice">Ceci ne confirme pas le paiement. L'administrateur vérifiera que l'argent est bien arrivé sur le compte.</p>}
        <Field label={cfg[2]}><textarea rows={3} required={cfg[3]} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {mode !== 'claim' && (
          <Field label={mode === 'delivered' ? "Photo à l'adresse de livraison (obligatoire)" : 'Photo (facultatif)'}>
            <label className="upload small">{file ? <img src={URL.createObjectURL(file)} alt="Photo jointe" /> : <><Camera size={20} /><span>Prendre une photo</span></>}
              <input type="file" accept="image/*" capture="environment" required={mode === 'delivered'} onChange={(e) => setFile(e.target.files[0])} /></label>
          </Field>
        )}
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

const NEXT_HINT = { assigned: 'Passez récupérer le colis à la boutique', picked_up: 'Colis en main : partez livrer', on_the_way: 'Remettez le colis et faites payer par QR' };

function Mission({ o, onSheet, step, onRefuse, onPay }) {
  const next = NEXT[o.delivery_status];
  const closed = ['delivered', 'failed', 'cancelled'].includes(o.delivery_status);
  const paid = o.payment_status === 'confirmed';
  // Itinéraire routier depuis la position actuelle du livreur (pas juste un point sur la carte).
  const pickupUrl = directionsUrl(null, null, o.pickup_latitude, o.pickup_longitude, o.pickup_address);
  const dropoffUrl = directionsUrl(null, null, o.dropoff_latitude, o.dropoff_longitude, o.customer_address);
  return (
    <article className={'mission' + (closed ? ' closed' : '')}>
      {!closed && <div className="mission-eta"><b>{next ? NEXT_HINT[o.delivery_status] : 'Mission en cours'}</b><span>#{o.id} · {LABELS[o.delivery_status]}</span></div>}
      {o.pickup_address && <div className="mission-client mission-pickup">
        <Avatar u={{ first_name: o.pickup_name }} size={40} />
        <div><small>POINT D’ENLÈVEMENT</small><b>{o.pickup_name}</b><span>{o.pickup_address}</span>{o.pickup_phone && <a href={'tel:' + o.pickup_phone}>{o.pickup_phone}</a>}
          <MapLink latitude={o.pickup_latitude} longitude={o.pickup_longitude} address={o.pickup_address} /></div>
      </div>}
      <div className="mission-client">
        <Avatar u={{ first_name: o.customer_name }} size={44} />
        <div><b>{o.customer_name}</b><span>{o.customer_address}</span>
          <MapLink latitude={o.dropoff_latitude} longitude={o.dropoff_longitude} address={o.customer_address} /></div>
      </div>
      <div className={'mission-pay' + (paid ? ' ok' : '')}>
        <span>{paid ? 'Livraison payée' : o.payment_choice === 'online' ? 'Paiement en ligne en attente' : 'À faire payer'}</span><b className="amount">{money(o.amount)}</b>
      </div>
      {!paid && !closed && onPay && <button className="btn pay-collect" onClick={() => onPay(o)}><Wallet size={18} />Encaisser par Wave / Orange Money</button>}
      <p className="mission-items">{o.items_description}</p>
      {o.items_photo && <a className="order-items-photo" href={o.items_photo} target="_blank" rel="noreferrer"><img src={o.items_photo} alt="Photo du colis" /><span>Photo du colis</span></a>}
      <Steps status={o.delivery_status} dark />
      {!closed && (<>
        <div className="mission-links">
          <a className="btn ghost" href={'tel:' + o.customer_phone}><Phone size={18} />Appeler</a>
          {o.pickup_address && <a className="btn ghost" href={pickupUrl} target="_blank" rel="noreferrer"><Navigation size={18} />Itinéraire enlèvement</a>}
          <a className="btn ghost" href={dropoffUrl} target="_blank" rel="noreferrer"><Navigation size={18} />Itinéraire livraison</a>
        </div>
        {next && <button className="btn primary big" onClick={() => (next[0] === 'delivered' ? onSheet('delivered', o) : step(o, next[0]))}>{next[1]}</button>}
        <div className="mission-more">
          {!paid && <button className="btn link" onClick={() => onSheet('claim', o)}><BellRing size={16} />Le client dit avoir payé</button>}
          {o.delivery_status === 'assigned' && <button className="btn link danger-text" onClick={() => onRefuse(o)}><PackageX size={16} />Refuser la course</button>}
          <button className="btn link danger-text" onClick={() => onSheet('failed', o)}><PackageX size={16} />Signaler un échec</button>
        </div>
      </>)}
    </article>
  );
}

export default function Driver({ me }) {
  const [orders, reload, err] = useLoad('/orders/');
  const [accounts] = useLoad('/merchant-accounts/');
  const [payOptions] = useLoad('/public/payment-options/');
  const [payOrder, setPayOrder] = useState(null);
  const [gains, reloadGains] = useLoad('/driver/earnings/');
  const [tour, setTour] = useState(null);
  const [tab, setTab] = useState('live');
  const [qr, setQr] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [available, setAvailable] = useState(Boolean(me.is_available));
  const [offers, setOffers] = useState([]);
  const [availabilityError, setAvailabilityError] = useState('');
  const [offerBusy, setOfferBusy] = useState(null);
  const [pool, setPool] = useState({ orders: [], busy: false });
  const [takeBusy, setTakeBusy] = useState(null);
  const [refusalOrder, setRefusalOrder] = useState(null);
  const [refusalReason, setRefusalReason] = useState('');
  const [refusalError, setRefusalError] = useState('');
  const [refusalBusy, setRefusalBusy] = useState(false);
  const latestPosition = useRef(null);
  const lastLocationSent = useRef(0);
  const toast = useToast();
  const step = async (o, status) => {
    try { await api(`/orders/${o.id}/delivery-status/`, { method: 'POST', body: { status } }); reload(); toast(status === 'picked_up' ? 'Colis récupéré' : 'En route'); }
    catch (x) { toast(x.message, 'warn'); }
  };
  const live = (orders || []).filter((o) => !['delivered', 'failed', 'cancelled'].includes(o.delivery_status));
  const done = (orders || []).filter((o) => ['delivered', 'failed', 'cancelled'].includes(o.delivery_status));
  const tourRank = Object.fromEntries((tour?.stops || []).filter((s) => s.kind === 'dropoff').map((s, i) => [s.orders[0], i]));
  const list = tab === 'live' ? [...live].sort((a, b) => (tourRank[a.id] ?? 99) - (tourRank[b.id] ?? 99)) : done;
  const liveKey = live.map((o) => o.id + o.delivery_status).join(',');
  useEffect(() => {
    if (live.length < 2) { setTour(null); return; }
    api('/driver/tour/').then(setTour).catch(() => setTour(null));
  }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const toCollect = live.filter((o) => o.payment_status !== 'confirmed').reduce((s, o) => s + Number(o.amount), 0);

  useEffect(() => {
    if (!available) { setOffers([]); setPool({ orders: [], busy: false }); return undefined; }
    if (!navigator.geolocation) {
      setAvailabilityError("La géolocalisation n'est pas disponible sur cet appareil.");
      return undefined;
    }
    const sendLocation = (position) => {
      latestPosition.current = position.coords;
      if (Date.now() - lastLocationSent.current < 25000) return;
      lastLocationSent.current = Date.now();
      api('/driver/availability/', { method: 'POST', body: {
        available: true,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      } }).then(() => setAvailabilityError('')).catch((error) => setAvailabilityError(error.message));
    };
    const pollOffers = () => {
      api('/driver/offers/').then(setOffers).catch((error) => setAvailabilityError(error.message));
      api('/driver/open-orders/').then(setPool).catch(() => {});
    };
    const watchId = navigator.geolocation.watchPosition(
      sendLocation,
      () => setAvailabilityError("Position GPS perdue. Vérifiez l'autorisation de localisation."),
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 },
    );
    const locationTimer = setInterval(() => {
      if (latestPosition.current) sendLocation({ coords: latestPosition.current });
    }, 30000);
    const offerTimer = setInterval(pollOffers, 10000);
    pollOffers();
    return () => {
      navigator.geolocation.clearWatch(watchId);
      clearInterval(locationTimer);
      clearInterval(offerTimer);
    };
  }, [available]);

  const toggleAvailability = async () => {
    setAvailabilityError('');
    if (available) {
      try {
        await api('/driver/availability/', { method: 'POST', body: { available: false } });
        setAvailable(false);
      } catch (error) { setAvailabilityError(error.message); }
      return;
    }
    if (!navigator.geolocation) {
      setAvailabilityError("La géolocalisation n'est pas disponible sur cet appareil.");
      return;
    }
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        await api('/driver/availability/', { method: 'POST', body: {
          available: true, latitude: coords.latitude, longitude: coords.longitude,
        } });
        latestPosition.current = coords;
        lastLocationSent.current = Date.now();
        setAvailable(true);
      } catch (error) { setAvailabilityError(error.message); }
    }, () => setAvailabilityError("Autorisez la localisation pour recevoir des propositions de livraison."), {
      enableHighAccuracy: true, timeout: 15000, maximumAge: 0,
    });
  };

  const respondToOffer = async (offer, accepted) => {
    setOfferBusy(offer.id);
    setAvailabilityError('');
    try {
      const result = await api(`/driver/offers/${offer.id}/respond/`, {
        method: 'POST', body: { accepted },
      });
      setOffers((items) => items.filter((item) => item.id !== offer.id));
      if (accepted) reload();
      toast(result.detail, accepted ? 'ok' : 'warn');
    } catch (error) { setAvailabilityError(error.message); }
    finally { setOfferBusy(null); }
  };

  const takeOrder = async (o) => {
    setTakeBusy(o.id);
    setAvailabilityError('');
    try {
      const result = await api(`/driver/open-orders/${o.id}/take/`, { method: 'POST' });
      api('/driver/open-orders/').then(setPool).catch(() => setPool({ orders: [], busy: true }));
      setOffers([]);
      reload();
      toast(result.detail);
    } catch (error) {
      setAvailabilityError(error.message);
      api('/driver/open-orders/').then(setPool).catch(() => {});
    } finally { setTakeBusy(null); }
  };

  const refuseMission = async (event) => {
    event.preventDefault();
    setRefusalBusy(true);
    setRefusalError('');
    try {
      const result = await api(`/orders/${refusalOrder.id}/refuse/`, {
        method: 'POST',
        body: { reason: refusalReason },
      });
      toast(result.detail, 'warn');
      setRefusalOrder(null);
      setRefusalReason('');
      reload();
    } catch (error) { setRefusalError(error.message); }
    finally { setRefusalBusy(false); }
  };

  return (
    <div className="driver">
      <BrandWatermark className="brand-watermark-driver" />
      <div className="driver-head">
        <div><Tag tone="dark">{tab === 'live' ? 'Mes missions' : 'Mes gains'}</Tag>
          <h1>Bonjour {me.first_name || me.username},<span className="accent">{live.length ? `${live.length} mission(s) en cours` : 'pas de mission en cours'}</span></h1>
          {live.length > 0 && <p>{money(toCollect)} à faire payer par QR aujourd'hui</p>}</div>
        <div className="driver-controls">
          <button className={'availability-toggle' + (available ? ' online' : '')} onClick={toggleAvailability} aria-pressed={available}>
            <i />{available ? 'Disponible pour les courses' : 'Me rendre disponible'}
          </button>
          <button className="icon" onClick={reload} aria-label="Actualiser"><RefreshCw size={20} /></button>
        </div>
      </div>
      <p className="availability-note">Votre position est partagée uniquement pendant votre disponibilité et tant que l’application reste ouverte.</p>
      <ErrorNote>{availabilityError}</ErrorNote>
      <AppAlerts role="driver" />
      {offers.map((offer) => {
        const o = offer.order;
        return <article className="driver-offer" key={offer.id}>
          <div className="driver-offer-head"><Tag tone="dark">Nouvelle proposition</Tag><span>Réponse avant {new Date(offer.expires_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></div>
          <h2>Commande #{o.id} · {money(o.amount)}</h2>
          <p><b>Enlèvement · {o.pickup_name}</b><br />{o.pickup_address}<MapLink latitude={o.pickup_latitude} longitude={o.pickup_longitude} address={o.pickup_address} /></p>
          <p><b>Livraison · {o.customer_name}</b><br />{o.customer_address}<MapLink latitude={o.dropoff_latitude} longitude={o.dropoff_longitude} address={o.customer_address} /></p>
          <p className="driver-offer-items">{o.items_description}</p>{o.items_photo && <a className="order-items-photo" href={o.items_photo} target="_blank" rel="noreferrer"><img src={o.items_photo} alt="Photo du colis" /><span>Photo du colis</span></a>}
          <div className="driver-offer-actions">
            <button className="btn ghost" onClick={() => respondToOffer(offer, false)} disabled={offerBusy === offer.id}>Refuser</button>
            <button className="btn primary" onClick={() => respondToOffer(offer, true)} disabled={offerBusy === offer.id}>{offerBusy === offer.id ? 'Envoi…' : 'Accepter la course'}</button>
          </div>
        </article>;
      })}
      {available && tab === 'live' && (pool.busy ? (
        <p className="availability-note">{pool.tour ? 'Vous êtes en tournée : aucun autre colis ne part de ce point d’enlèvement pour le moment.' : 'Terminez votre mission en cours pour voir les colis libres.'}</p>
      ) : pool.orders.length > 0 && (
        <section className="driver-pool" aria-label="Colis libres">
          <h2 className="driver-pool-title">Colis libres <span>{pool.orders.length}</span></h2>
          <p className="availability-note">{pool.tour ? 'Même point d’enlèvement que votre tournée : ajoutez-les avant de partir (5 colis maximum).' : 'Ces commandes attendent un livreur. Le premier qui la prend l’obtient.'}</p>
          {pool.orders.map((o) => (
            <article className="driver-offer driver-pool-card" key={o.id}>
              <div className="driver-offer-head"><Tag tone="dark">{o.delivery_zone || 'Course'}</Tag><span>à {String(o.distance_km).replace('.', ',')} km</span></div>
              <h2>Commande #{o.id} · {money(o.amount)}</h2>
              <p><b>Enlèvement · {o.pickup_name}</b><br />{o.pickup_address}<MapLink latitude={o.pickup_latitude} longitude={o.pickup_longitude} address={o.pickup_address} /></p>
              <p><b>Livraison</b><br />{o.customer_address}<MapLink latitude={o.dropoff_latitude} longitude={o.dropoff_longitude} address={o.customer_address} /></p>
              <p className="driver-offer-items">{o.items_description}</p>{o.items_photo && <a className="order-items-photo" href={o.items_photo} target="_blank" rel="noreferrer"><img src={o.items_photo} alt="Photo du colis" /><span>Photo du colis</span></a>}
              <div className="driver-offer-actions">
                <button className="btn primary" onClick={() => takeOrder(o)} disabled={takeBusy !== null}>{takeBusy === o.id ? 'Envoi…' : pool.tour ? 'Ajouter à ma tournée' : 'Prendre la course'}</button>
              </div>
            </article>
          ))}
        </section>
      ))}
      <ErrorNote>{err}</ErrorNote>
      {tab === 'done' && <MyEarnings data={gains} />}
      {tab === 'live' && <TourCard tour={tour} onPicked={reload} />}
      {!orders ? <Skeleton rows={3} /> : list.length === 0 ? (
        <Empty title={tab === 'live' ? 'Pas de mission pour le moment' : 'Aucune livraison terminée'} text={tab === 'live' ? 'Les courses acceptées apparaîtront ici. Activez votre disponibilité pour recevoir des propositions et voir les colis libres.' : ''} />
      ) : list.map((o) => <Mission key={o.id} o={o} step={step} onSheet={(mode, order) => setSheet({ mode, order })} onRefuse={(order) => { setRefusalOrder(order); setRefusalReason(''); setRefusalError(''); }} onPay={payOptions?.online ? setPayOrder : null} />)}
      <p className="rule">Vous n'encaissez jamais d'argent. Le client paie uniquement par QR code ou lien Wave / Orange Money.</p>
      <nav className="driver-tabs" aria-label="Navigation livreur">
        <button className={tab === 'live' ? 'on' : ''} onClick={() => setTab('live')}><Bike size={20} />En cours{live.length > 0 && <span className="nav-badge">{live.length}</span>}</button>
        <button className="qr-tab" onClick={() => setQr(true)}><QrCode size={24} /><span>QR code</span></button>
        <button className={tab === 'done' ? 'on' : ''} onClick={() => { setTab('done'); reloadGains(); }}><Wallet size={20} />Mes gains</button>
      </nav>
      {qr && <QrScreen accounts={accounts} onClose={() => setQr(false)} />}
      {payOrder && <PayLinkScreen order={payOrder} onClose={() => setPayOrder(null)} onPaid={reload} />}
      <StepSheet mode={sheet?.mode} order={sheet?.order} onClose={() => setSheet(null)} done={reload} />
      {refusalOrder && <Drawer open onClose={() => setRefusalOrder(null)} title={`Refuser la commande #${refusalOrder.id}`}
        footer={<><button className="btn ghost" onClick={() => setRefusalOrder(null)}>Annuler</button><button className="btn danger" form="refuse-mission" disabled={refusalBusy}>{refusalBusy ? 'Envoi…' : 'Refuser et remettre en libre'}</button></>}>
        <form id="refuse-mission" className="form" onSubmit={refuseMission}>
          <p className="muted">La commande sera reproposée à un autre livreur. Indiquez le motif du refus.</p>
          <Field label="Motif obligatoire"><textarea required maxLength={500} rows={3} value={refusalReason} onChange={(event) => setRefusalReason(event.target.value)} /></Field>
          <ErrorNote>{refusalError}</ErrorNote>
        </form>
      </Drawer>}
    </div>
  );
}
