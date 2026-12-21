import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Phone, MapPin, Package, UserRoundCheck, MessageCircle, AlertTriangle, FileDown } from 'lucide-react';
import { api, downloadFile } from '../api';
import AddressPicker from '../AddressPicker';
import { zoneForPoint } from '../zones';
import { useLoad, useToast, money, dateTime, userName, Badge, Rail, Chips, Drawer, Field, Empty, Skeleton, ErrorNote, LABELS, Avatar, Steps, PageHead, MapLink } from '../ui';

function ReceiptButton({ id }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const get = async () => {
    setBusy(true);
    try { await downloadFile(`/orders/${id}/receipt/`, `recu-${id}.pdf`); } catch (x) { toast(x.message, 'warn'); } finally { setBusy(false); }
  };
  return <button type="button" className="btn ghost" onClick={get} disabled={busy}><FileDown size={17} />{busy ? 'Préparation…' : 'Reçu de paiement (PDF)'}</button>;
}

const DELIVERY = [['all', 'Toutes'], ['created', 'Sans livreur'], ['assigned', 'Attribuées'], ['picked_up', 'Récupérées'], ['on_the_way', 'En route'], ['delivered', 'Livrées'], ['failed', 'Échecs'], ['cancelled', 'Annulées']];
const normalizeSearch = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr');
const CUSTOMER_UPDATES = {
  created: 'Votre commande est enregistrée. Nous préparons sa livraison.',
  assigned: 'Un livreur a été attribué à votre commande.',
  picked_up: 'Votre colis a été récupéré pour livraison.',
  on_the_way: 'Votre livreur est en route pour vous remettre le colis.',
  delivered: 'Votre commande a été marquée comme livrée. Merci pour votre confiance.',
  failed: 'La livraison rencontre une difficulté. Notre équipe reprendra contact avec vous.',
  cancelled: 'Votre commande a été annulée.',
};

function NewOrder({ open, onClose, drivers, customers, zones, done }) {
  const empty = { phone: '', name: '', address: '', items: '', delivery_zone: '', driver: '' };
  const [f, setF] = useState(empty);
  const [itemsPhoto, setItemsPhoto] = useState(null);
  const [point, setPoint] = useState(null);
  const detectedZone = useMemo(() => zoneForPoint(zones, point), [zones, point]);
  // La zone suit le point placé sur la carte ; l'administrateur peut encore la changer à la main.
  useEffect(() => { if (detectedZone) setF((x) => ({ ...x, delivery_zone: String(detectedZone.id) })); }, [detectedZone?.id]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const known = (customers || []).find((c) => f.phone && c.phone.replace(/\s/g, '') === f.phone.replace(/\s/g, ''));
  useEffect(() => { if (known) setF((x) => ({ ...x, name: x.name || known.name, address: x.address || known.address })); }, [known?.id]);
  useEffect(() => { if (!open) { setF(empty); setItemsPhoto(null); setPoint(null); setErr(''); } }, [open]);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const c = known && known.name === f.name && known.address === f.address ? known
        : await api('/customers/', { method: 'POST', body: { name: f.name, phone: f.phone, address: f.address } });
      const body = new FormData();
      body.append('customer', c.id);
      body.append('items_description', f.items);
      body.append('delivery_zone', Number(f.delivery_zone));
      if (point) {
        body.append('dropoff_latitude', point.latitude);
        body.append('dropoff_longitude', point.longitude);
      }
      if (f.driver) body.append('driver', f.driver);
      if (itemsPhoto) body.append('items_photo', itemsPhoto);
      const o = await api('/orders/', { method: 'POST', body });
      toast(f.driver ? `Commande #${o.id} créée et attribuée` : `Commande #${o.id} créée · recherche automatique d'un livreur`);
      done(); onClose();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <Drawer open={open} onClose={onClose} title="Nouvelle commande"
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" form="new-order" disabled={busy}>{busy ? 'Création…' : 'Créer la commande'}</button></>}>
      <form id="new-order" className="form" onSubmit={submit}>
        <fieldset><legend>Client</legend>
          <Field label="Téléphone" hint={known ? `Client connu : ${known.name}. Ses informations ont été reprises.` : 'Commencez par le téléphone pour retrouver un client existant.'}>
            <input required inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="77 123 45 67" />
          </Field>
          <Field label="Nom"><input required value={f.name} onChange={set('name')} /></Field>
          <AddressPicker
            id="new-order-address"
            label="Adresse de livraison"
            mapLabel="Point de livraison sur la carte (conseillé)"
            hint="Tapez l’adresse et choisissez une suggestion, ou touchez la carte : la zone et le tarif se règlent seuls."
            address={f.address}
            onAddress={(address) => setF((x) => ({ ...x, address }))}
            point={point}
            onPoint={setPoint}
            zones={zones}
            highlight={detectedZone}
          />
          {point && (detectedZone
            ? <p className="zone-detected">Zone détectée : <b>{detectedZone.name}</b> · livraison {money(detectedZone.fee)}</p>
            : <p className="muted">Ce point n’est dans aucune zone dessinée : choisissez la zone à la main ci-dessous.</p>)}
        </fieldset>
        <fieldset><legend>Commande</legend>
          <Field label="Nature du colis (facultatif)"><textarea rows={2} value={f.items} onChange={set('items')} placeholder="2 robes wax taille M" /></Field>
          <Field label="Photo du colis (facultative)" hint="Aide le livreur à identifier le colis.">
            <input type="file" accept="image/*" capture="environment" onChange={(event) => setItemsPhoto(event.target.files?.[0] || null)} />
            {itemsPhoto && <span className="hint">{itemsPhoto.name}</span>}
          </Field>
          <Field label="Zone de livraison">
            <select required value={f.delivery_zone} onChange={set('delivery_zone')}>
              <option value="">Choisir une zone</option>
              {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name} · {money(zone.fee)}</option>)}
            </select>
          </Field>
          {f.delivery_zone && <p className="muted">À payer par QR (tarif de la zone) : <b>{money(zones.find((zone) => zone.id === Number(f.delivery_zone))?.fee || 0)}</b></p>}
          <Field label="Livreur" hint="Laissez « Pas encore » pour lancer automatiquement le dispatch GPS.">
            <select value={f.driver} onChange={set('driver')}>
              <option value="">Pas encore</option>
              {drivers.map((u) => <option key={u.id} value={u.id}>{userName(u)}</option>)}
            </select>
          </Field>
        </fieldset>
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

function OrderDetail({ order, onClose, drivers, byId, txs, accounts, allOrders, done }) {
  const [driverSearch, setDriverSearch] = useState('');
  const [releaseReason, setReleaseReason] = useState('');
  const [releaseError, setReleaseError] = useState('');
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [retryingNotification, setRetryingNotification] = useState(null);
  useEffect(() => {
    setDriverSearch('');
    setReleaseReason('');
    setReleaseError('');
    setRetryingNotification(null);
  }, [order?.id]);
  const toast = useToast();
  if (!order) return null;
  const c = order.customer_detail;
  const tx = (txs || []).find((t) => t.match?.order === order.id);
  const acc = tx && (accounts || []).find((a) => a.id === tx.merchant_account);
  const trackingUrl = new URL('/', window.location.origin);
  trackingUrl.searchParams.set('suivi', order.id);
  const updateText = CUSTOMER_UPDATES[order.delivery_status] || 'Le statut de votre commande a été mis à jour.';
  const whatsappText = `Bonjour ${c.name}, ${updateText} Suivez votre colis Nio Far Logistic (#${order.id}) : ${trackingUrl.toString()}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(whatsappText)}`;
  const occupied = new Set((allOrders || []).filter((o) => o.id !== order.id && o.driver && ['assigned', 'picked_up', 'on_the_way'].includes(o.delivery_status)).map((o) => o.driver));
  const query = normalizeSearch(driverSearch.trim());
  const available = drivers.filter((u) => u.id !== order.driver && !occupied.has(u.id)
    && (!query || normalizeSearch(`${userName(u)} ${u.zone || ''} ${u.matricule || ''}`).includes(query)));
  const assign = async (driver) => {
    await api(`/orders/${order.id}/`, { method: 'PATCH', body: { driver: driver || null } });
    toast(driver ? `Attribuée à ${userName(byId[driver])}` : 'Livreur retiré'); done();
  };
  const release = async (event) => {
    event.preventDefault();
    setReleaseBusy(true);
    setReleaseError('');
    try {
      const result = await api(`/orders/${order.id}/release/`, {
        method: 'POST',
        body: { reason: releaseReason },
      });
      toast(result.detail);
      setReleaseReason('');
      done();
    } catch (error) { setReleaseError(error.message); }
    finally { setReleaseBusy(false); }
  };
  const retryNotification = async (notificationId) => {
    setRetryingNotification(notificationId);
    try {
      const notification = await api(`/orders/${order.id}/retry-notification/`, {
        method: 'POST',
        body: { notification_id: notificationId },
      });
      toast(notification.status === 'sent' ? 'SMS envoyé' : 'Échec du renvoi SMS');
      done();
    } catch (error) { toast(error.message); }
    finally { setRetryingNotification(null); }
  };
  const fees = tx ? Number(tx.fees) : 0;
  return (
    <Drawer open onClose={onClose} title={`Commande #${order.id}`} wide>
      <div className="detail">
        <section className="sheet">
          {order.pickup_address && <div className="spot"><span className="spot-ico"><MapPin size={20} /></span>
            <div><b>Point d’enlèvement · {order.pickup_name}</b><span>{order.pickup_address}</span><a href={'tel:' + order.pickup_phone}>{order.pickup_phone}</a>
              <MapLink latitude={order.pickup_latitude} longitude={order.pickup_longitude} address={order.pickup_address} /></div></div>}
          <div className="sheet-head"><Badge s={order.delivery_status} /><Badge s={order.payment_status} /></div>
          <div className="who">
            <Avatar u={{ first_name: c.name }} size={46} />
            <div><b>{c.name}</b><a href={'tel:' + c.phone}>{c.phone}</a></div>
          </div>
          <div className="spot"><span className="spot-ico"><MapPin size={20} /></span>
            <div><b>Point de livraison</b><span>{c.address}</span>
              <MapLink latitude={order.dropoff_latitude ?? c.latitude} longitude={order.dropoff_longitude ?? c.longitude} address={c.address} /></div></div>
          {order.items_description && <div className="note"><Package size={15} />{order.items_description}</div>}
          {order.items_photo && <a className="order-items-photo" href={order.items_photo} target="_blank" rel="noreferrer"><img src={order.items_photo} alt="Photo du colis" /><span>Photo du colis</span></a>}
          {order.delivery_status === 'assigned' && <p className={order.pickup_overdue ? 'notice check pickup-overdue' : 'notice'}>
            {order.pickup_overdue
              ? <><AlertTriangle size={16} />Le livreur n’a pas récupéré la commande après {order.pickup_wait_minutes} min.</>
              : `Attente de récupération : ${order.pickup_wait_minutes ?? 0} min.`}
          </p>}
          {order.pickup_overdue && <form className="release-order-form" onSubmit={release}>
            <Field label="Motif de remise en libre"><textarea required maxLength={500} rows={2} value={releaseReason} onChange={(event) => setReleaseReason(event.target.value)} /></Field>
            <ErrorNote>{releaseError}</ErrorNote>
            <button className="btn danger" disabled={releaseBusy}>{releaseBusy ? 'Libération…' : 'Remettre la commande en libre'}</button>
          </form>}
          {!order.driver && order.delivery_status === 'created' && order.pickup_latitude != null && order.pickup_longitude != null
            && <p className="notice">Recherche automatique d’un livreur disponible à proximité.</p>}
          {order.rating && <section className="order-feedbacks">
            <h3>Note du client</h3>
            <article><b className="rating-stars-static">{'★'.repeat(order.rating.stars)}<span>{'★'.repeat(5 - order.rating.stars)}</span> {order.rating.stars}/5</b>{order.rating.comment && <p>{order.rating.comment}</p>}<small>{dateTime(order.rating.created_at)}</small></article>
          </section>}
          {order.feedbacks?.length > 0 && <section className="order-feedbacks">
            <h3>Retours du client</h3>
            {order.feedbacks.map((feedback) => <article key={feedback.id}>
              <b>{feedback.category_label}</b>{feedback.message && <p>{feedback.message}</p>}
              <small>{dateTime(feedback.created_at)}</small>
            </article>)}
          </section>}
          {order.notifications?.length > 0 && <section className="order-notifications">
            <h3>Notifications SMS</h3>
            {order.notifications.map((notification) => <article key={notification.id}>
              <div><b>{notification.event_type === 'pickup_delay' ? 'Retard à l’enlèvement' : LABELS[notification.event_status] || notification.event_status}</b>
                <span className={'sms-status ' + notification.status}>
                  {notification.status === 'sent' ? 'Envoyée' : notification.status === 'pending' ? 'En attente' : 'Échec'}
                </span></div>
              <p>{notification.message}</p>
              {notification.error && <small className="sms-error">{notification.error}</small>}
              {notification.status === 'failed' && <button className="btn ghost small" onClick={() => retryNotification(notification.id)} disabled={retryingNotification === notification.id}>
                {retryingNotification === notification.id ? 'Renvoi…' : 'Renvoyer le SMS'}
              </button>}
            </article>)}
          </section>}
          {order.payment_status === 'confirmed' && <ReceiptButton id={order.id} />}
          <a className="btn whatsapp-share" href={whatsappUrl} target="_blank" rel="noreferrer"><MessageCircle size={17} />Partager la mise à jour sur WhatsApp</a>
          <small className="whatsapp-hint">Le message reprend le statut actuel. Vérifiez-le puis envoyez-le dans WhatsApp.</small>
          <dl className="bill">
            {Number(order.products_amount) > 0 && <div><dt>Montant des articles (ancienne commande)</dt><dd>{money(order.products_amount)}</dd></div>}
            {order.delivery_zone_name && <div><dt>Livraison · {order.delivery_zone_name}</dt><dd>{money(order.delivery_fee)}</dd></div>}
            {tx && <div><dt>Frais {acc ? (acc.provider === 'wave' ? 'Wave' : 'Orange Money') : 'prestataire'}</dt><dd className="neg">− {money(fees)}</dd></div>}
            <div className="total"><dt>{tx ? 'Net encaissé' : 'À payer par QR'}</dt><dd>{money(Number(order.amount) - fees)}</dd></div>
          </dl>
          {tx ? <p className="paid">{acc ? (acc.provider === 'wave' ? 'Wave' : 'Orange Money') : 'Paiement'} · reçu le {dateTime(tx.received_at)} · réf. {tx.provider_reference}{tx.match.mode === 'manual' ? ` · rapprochement manuel : ${tx.match.reason}` : ''}</p>
            : <p className="unpaid">Aucun paiement rapproché pour l'instant. La commande passera en « Payée » dès qu'une transaction correspondante sera importée.</p>}
        </section>

        <section className="sheet">
          <div className="driver-search-head"><div><span className="section-kicker">Attribution intelligente</span><h3>Livreur disponible dans la zone</h3></div><span className="available-count">{available.length} disponible{available.length > 1 ? 's' : ''}</span></div>
          <label className="search driver-search"><Search size={17} /><input value={driverSearch} onChange={(e) => setDriverSearch(e.target.value)} placeholder="Rechercher un quartier ou un livreur" aria-label="Rechercher un livreur par zone ou par nom" /></label>
          <p className="muted driver-search-hint">La zone renseignée dans le profil du livreur est comparée à votre recherche. Les livreurs déjà en mission sont masqués.</p>
          {order.driver && <div className="driver-result current"><Avatar u={byId[order.driver]} /><span><b>{userName(byId[order.driver])}</b><small>{byId[order.driver]?.zone || 'Zone non renseignée'}</small></span><span className="driver-presence">Attribué</span></div>}
          <div className="driver-results">
            {available.map((u) => <button key={u.id} className={'driver-result' + (u.id === order.driver ? ' selected' : '')} onClick={() => assign(String(u.id))} disabled={order.delivery_status === 'delivered'}>
              <Avatar u={u} /><span><b>{userName(u)}</b><small>{u.zone || 'Zone non renseignée'}{u.matricule ? ` · ${u.matricule}` : ''}</small></span><span className="driver-presence">{u.id === order.driver ? 'Attribué' : <><UserRoundCheck size={15} /> Disponible</>}</span>
            </button>)}
            {!available.length && <p className="driver-no-results">Aucun livreur disponible ne correspond à cette zone. Essayez un autre quartier ou vérifiez les profils des livreurs.</p>}
          </div>
        </section>

        <section className="sheet">
          <h3>Suivi de la course</h3>
          <Steps status={order.delivery_status} events={order.events} createdAt={order.created_at} byId={byId} />
        </section>
      </div>
    </Drawer>
  );
}

export default function Orders({ params = {}, setParams, go }) {
  const [orders, reload, err] = useLoad('/orders/');
  const [users] = useLoad('/users/');
  const [customers, reloadCustomers] = useLoad('/customers/');
  const [pickupLocation, , pickupError] = useLoad('/pickup-location/');
  const [allZones, , zonesError] = useLoad('/delivery-zones/');
  const zones = allZones && allZones.filter((zone) => zone.is_active);
  const [txs] = useLoad('/transactions/');
  const [accounts] = useLoad('/merchant-accounts/');
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const delivery = params.delivery || 'all';
  const payment = params.payment || 'all';
  const [driver, setDriver] = useState('');
  const pickupOverdue = Boolean(params.pickupOverdue);
  const feedbackOnly = Boolean(params.feedbackOnly);
  useEffect(() => {
    const timer = setInterval(reload, 30000);
    return () => clearInterval(timer);
  }, [reload]);

  const drivers = (users || []).filter((u) => u.role === 'driver' && u.is_active);
  const byId = Object.fromEntries((users || []).map((u) => [u.id, u]));
  const counts = useMemo(() => Object.fromEntries(DELIVERY.map(([k]) => [k, (orders || []).filter((o) => k === 'all' || o.delivery_status === k).length])), [orders]);
  const list = (orders || []).filter((o) =>
    (delivery === 'all' || o.delivery_status === delivery)
    && (payment === 'all' || (payment === 'pending' ? o.payment_status !== 'confirmed' : o.payment_status === payment))
    && (!pickupOverdue || o.pickup_overdue)
    && (!feedbackOnly || o.feedbacks?.length > 0)
    && (!driver || String(o.driver) === driver)
    && (!q || `${o.id} ${o.customer_detail.name} ${o.customer_detail.phone} ${o.customer_detail.address}`.toLowerCase().includes(q.toLowerCase())));
  const open = orders?.find((o) => o.id === params.open);
  const refresh = () => { reload(); reloadCustomers(); };
  const startCreate = () => {
    if (!pickupLocation?.configured) { go('pickup'); return; }
    if (!zones?.length) { go('zones'); return; }
    setCreating(true);
  };

  return (
    <div className="page">
      <PageHead tag="Commandes" title="Chaque commande," accent="du comptoir à la porte">
        <button className="btn primary" onClick={startCreate}>
          <Plus size={18} />{!pickupLocation?.configured ? 'Configurer le point de collecte' : !zones?.length ? 'Configurer les zones et tarifs' : 'Nouvelle commande'}
        </button>
      </PageHead>
      <ErrorNote>{pickupError}</ErrorNote>
      <ErrorNote>{zonesError}</ErrorNote>
      {pickupLocation && !pickupLocation.configured && <p className="notice">Configurez une fois le point de collecte GPS pour activer l’attribution automatique des nouvelles commandes.</p>}
      {zones && zones.length === 0 && <p className="notice">Ajoutez ou activez au moins une zone et son tarif dans « Zones et tarifs » avant de créer des commandes.</p>}
      <Chips value={delivery} onChange={(v) => setParams({ ...params, delivery: v })} options={DELIVERY.map(([k, l]) => [k, l, counts[k]])} />
      {(pickupOverdue || feedbackOnly) && <p className="notice">
        {pickupOverdue ? 'Commandes attribuées depuis au moins 5 minutes sans récupération.' : 'Commandes avec un retour client.'}
        <button className="btn link" onClick={() => setParams({ ...params, pickupOverdue: undefined, feedbackOnly: undefined })}>Afficher toutes les commandes</button>
      </p>}
      <div className="toolbar">
        <label className="search"><Search size={16} /><input placeholder="Rechercher un client, un téléphone, un n°" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" /></label>
        <select value={payment} onChange={(e) => setParams({ ...params, payment: e.target.value })} aria-label="Paiement">
          <option value="all">Tous les paiements</option><option value="pending">Non payées</option><option value="confirmed">Payées</option><option value="to_check">À vérifier</option>
        </select>
        <select value={driver} onChange={(e) => setDriver(e.target.value)} aria-label="Livreur">
          <option value="">Tous les livreurs</option>{drivers.map((u) => <option key={u.id} value={u.id}>{userName(u)}</option>)}
        </select>
      </div>
      <ErrorNote>{err}</ErrorNote>
      {!orders ? <Skeleton /> : list.length === 0 ? (
        orders.length === 0 ?         <Empty title="Aucune commande" text="Créez la première commande pour lancer la recherche automatique d'un livreur." action={<button className="btn primary" onClick={startCreate}>Nouvelle commande</button>} />
          : <Empty icon={Search} title="Aucune commande ne correspond" text="Modifiez la recherche ou les filtres." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>N°</th><th>Client</th><th>Livraison</th><th>Livreur</th><th>Paiement</th><th className="r">Montant</th></tr></thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} onClick={() => setParams({ ...params, open: o.id })} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setParams({ ...params, open: o.id })}>
                  <td className="muted">#{o.id}</td>
                  <td><b>{o.customer_detail.name}</b><small>{o.customer_detail.address}</small></td>
                  <td><Rail status={o.delivery_status} compact /><small>{LABELS[o.delivery_status]}{o.pickup_overdue ? ' · En retard' : ''}</small></td>
                  <td>{o.driver ? userName(byId[o.driver]) : <span className="muted">
                    {o.delivery_status === 'created' && o.pickup_latitude != null && o.pickup_longitude != null
                      ? 'Recherche automatique' : 'À attribuer'}
                  </span>}</td>
                  <td><Badge s={o.payment_status} /></td>
                  <td className="r amount">{money(o.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NewOrder open={creating} onClose={() => setCreating(false)} drivers={drivers} customers={customers} zones={zones || []} done={refresh} />
      <OrderDetail order={open} onClose={() => setParams({ ...params, open: undefined })} drivers={drivers} byId={byId} txs={txs} accounts={accounts} allOrders={orders} done={reload} />
    </div>
  );
}
