/* Mode démo : une fausse API en mémoire qui reproduit les règles du backend Django
   (rapprochement, droits admin / livreur, journal). Activé avec VITE_DEMO=1.
   Les données repartent de zéro à chaque rechargement de la page. */

const now = Date.now();
const ago = (min) => new Date(now - min * 60000).toISOString();
const svg = (body, w = 320, h = 210) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`);

/* Faux QR code : motif déterministe avec les trois repères d'angle */
function fakeQr(seed, color) {
  let s = seed, cells = '';
  const n = 25, c = 8;
  const finder = (x, y) => `<rect x="${x * c}" y="${y * c}" width="${7 * c}" height="${7 * c}" fill="${color}"/><rect x="${(x + 1) * c}" y="${(y + 1) * c}" width="${5 * c}" height="${5 * c}" fill="#fff"/><rect x="${(x + 2) * c}" y="${(y + 2) * c}" width="${3 * c}" height="${3 * c}" fill="${color}"/>`;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const inFinder = (x < 8 && y < 8) || (x > 16 && y < 8) || (x < 8 && y > 16);
    s = (s * 16807) % 2147483647;
    if (!inFinder && s % 100 < 46) cells += `<rect x="${x * c}" y="${y * c}" width="${c}" height="${c}" fill="${color}"/>`;
  }
  return svg(`<rect width="200" height="200" fill="#fff"/>${cells}${finder(0, 0)}${finder(18, 0)}${finder(0, 18)}<rect x="74" y="88" width="52" height="24" rx="4" fill="#fff"/><text x="100" y="105" font-family="sans-serif" font-size="12" font-weight="700" text-anchor="middle" fill="${color}">DÉMO</text>`, 200, 200);
}
const card = (title, tint, lines) => svg(`<rect width="320" height="210" rx="14" fill="${tint}"/><rect x="16" y="16" width="70" height="88" rx="6" fill="#fff" opacity=".7"/><text x="102" y="38" font-family="sans-serif" font-size="14" font-weight="700" fill="#1b2430">${title}</text>${lines.map((l, i) => `<text x="102" y="${62 + i * 20}" font-family="sans-serif" font-size="11" fill="#3b4652">${l}</text>`).join('')}<rect x="16" y="150" width="288" height="8" rx="4" fill="#fff" opacity=".6"/><rect x="16" y="168" width="200" height="8" rx="4" fill="#fff" opacity=".6"/>`);
const face = (bg, skin) => svg(`<rect width="200" height="200" fill="${bg}"/><circle cx="100" cy="82" r="40" fill="${skin}"/><path d="M30 200c6-48 36-70 70-70s64 22 70 70z" fill="#0e5e4a"/>`, 200, 200);

const db = {
  users: [
    { id: 1, username: 'admin', password: 'admin123', first_name: 'Awa', last_name: 'Diallo', phone: '', matricule: '', role: 'admin', is_active: true },
    { id: 2, username: 'moussa', password: 'livreur123', first_name: 'Moussa', last_name: 'Diop', phone: '77 123 45 67', matricule: 'DK-2231-AF', role: 'driver', is_active: true },
    { id: 3, username: 'fatou', password: 'livreur123', first_name: 'Fatou', last_name: 'Sall', phone: '77 987 65 43', matricule: 'DK-8810-BB', role: 'driver', is_active: true },
    { id: 4, username: 'ousmane', password: 'livreur123', first_name: 'Ousmane', last_name: 'Gueye', phone: '77 555 11 22', matricule: 'DK-4521-BC', role: 'driver', is_active: true },
  ],
  documents: [
    { id: 1, driver: 2, kind: 'photo', number: '', expires_on: null, file: face('#dbe7e1', '#7a4b2a'), created_at: ago(9000) },
    { id: 2, driver: 2, kind: 'cni', number: '1 751 1990 01234', expires_on: '2031-03-14', file: card("Carte d'identité", '#cfe3f2', ['République du Sénégal', 'DIOP Moussa', 'N° 1 751 1990 01234']), created_at: ago(9000) },
    { id: 3, driver: 2, kind: 'permis', number: 'SN-P-551203', expires_on: '2029-08-01', file: card('Permis de conduire', '#f3d9c4', ['Catégorie A', 'DIOP Moussa', 'N° SN-P-551203']), created_at: ago(9000) },
    { id: 4, driver: 2, kind: 'carte_grise', number: 'CG-2231-AF', expires_on: null, file: card('Carte grise', '#e4e9d2', ['Moto TVS 125', 'DK-2231-AF']), created_at: ago(9000) },
    { id: 5, driver: 2, kind: 'assurance', number: 'AXA-77120', expires_on: '2027-01-31', file: card('Assurance', '#e9dff3', ['Police AXA-77120', 'Valable au 31/01/2027']), created_at: ago(9000) },
    { id: 6, driver: 3, kind: 'photo', number: '', expires_on: null, file: face('#f1e3d3', '#5a3620'), created_at: ago(5000) },
    { id: 7, driver: 3, kind: 'cni', number: '2 751 1996 07781', expires_on: '2030-05-02', file: card("Carte d'identité", '#cfe3f2', ['République du Sénégal', 'SALL Fatou']), created_at: ago(5000) },
    { id: 8, driver: 4, kind: 'photo', number: '', expires_on: null, file: face('#e2efe9', '#6b3f22'), created_at: ago(300) },
    { id: 9, driver: 4, kind: 'cni', number: '1 751 1995 02345', expires_on: '2032-11-20', file: card("Carte d'identité", '#cfe3f2', ['République du Sénégal', 'GUEYE Ousmane']), created_at: ago(300) },
    { id: 10, driver: 4, kind: 'permis', number: 'SN-P-889201', expires_on: '2025-06-30', file: card('Permis de conduire', '#f3d9c4', ['Catégorie A', 'GUEYE Ousmane', 'Expiré le 30/06/2025']), created_at: ago(300) },
    { id: 11, driver: 4, kind: 'carte_grise', number: 'CG-4521-BC', expires_on: null, file: card('Carte grise', '#e4e9d2', ['Moto Jakarta 110', 'DK-4521-BC']), created_at: ago(300) },
  ],
  customers: [
    { id: 1, name: 'Aïssatou Ndiaye', phone: '77 000 11 22', address: 'Sacré-Cœur 3, villa 112, près de la boulangerie' },
    { id: 2, name: 'Ibrahima Fall', phone: '76 000 33 44', address: 'Point E, rue 4, immeuble bleu 2e étage' },
    { id: 3, name: 'Mariama Ba', phone: '78 000 55 66', address: 'Almadies, route de Ngor, résidence Les Filaos' },
    { id: 4, name: 'Cheikh Sarr', phone: '70 000 77 88', address: 'Mermoz, en face de la pharmacie' },
    { id: 5, name: 'Khady Mbaye', phone: '77 000 99 00', address: 'Ouakam, cité Avion, maison 45' },
  ],
  accounts: [
    { id: 1, provider: 'wave', label: 'Boutique principale', merchant_reference: 'WAVE-M-30021', qr_image: fakeQr(17, '#0e7aa6'), is_active: true },
    { id: 2, provider: 'orange_money', label: 'Boutique principale', merchant_reference: 'OM-M-88410', qr_image: fakeQr(91, '#c25700'), is_active: true },
  ],
  pickupLocation: null,
  zones: [
    { id: 1, name: 'Dakar Plateau', fee: '2000', is_active: true },
    { id: 2, name: 'Point E · Fann', fee: '2000', is_active: true },
    { id: 3, name: 'Mermoz · Sacré-Cœur', fee: '2500', is_active: true },
    { id: 4, name: 'Ouakam · Almadies · Ngor', fee: '3000', is_active: true },
    { id: 5, name: 'Pikine · Guédiawaye', fee: '3500', is_active: true },
    { id: 6, name: 'Rufisque', fee: '5000', is_active: false },
  ],
  orders: [], transactions: [], matches: [], events: [], feedbacks: [], logs: [],
  seq: { zone: 6, order: 0, tx: 0, ev: 0, log: 0, feedback: 0, cust: 5, user: 4, doc: 11, acc: 2 },
};

const log = (user, action, type, id, details = {}, at) => db.logs.unshift({ id: ++db.seq.log, user, action, object_type: type, object_id: String(id), details, created_at: at || new Date().toISOString() });
const event = (order, status, author, note = '', at, proof = '') => {
  order.delivery_status = status;
  db.events.push({ id: ++db.seq.ev, order: order.id, status, note, proof, author, created_at: at || new Date().toISOString() });
  log(author, 'delivery.status', 'Order', order.id, { status }, at);
};
function seedOrder(customer, items, driver, steps, payment = 'pending', at = 300, zone = 1) {
  const fee = db.zones.find((z) => z.id === zone).fee;
  const amount = fee; // le client paie par QR uniquement le tarif de la zone
  const o = { id: ++db.seq.order, customer, items_description: items, amount, items_amount: '0', delivery_zone: zone, delivery_fee: fee, driver, payment_status: payment, delivery_status: 'created', created_by: 1, created_at: ago(at), updated_at: ago(at) };
  db.orders.push(o);
  log(1, 'order.created', 'Order', o.id, { amount: String(amount) }, ago(at));
  steps.forEach((s, i) => event(o, s, s === 'assigned' ? 1 : driver, '', ago(at - 10 - i * 15)));
  return o;
}
function seedTx(account, ref, amount, fees, phone, status, minAgo, orderId) {
  const t = { id: ++db.seq.tx, merchant_account: account, provider_reference: ref, amount: String(amount), fees: String(fees), received_at: ago(minAgo), payer_phone: phone, status, created_at: ago(minAgo) };
  db.transactions.push(t);
  log(1, 'transaction.recorded', 'Transaction', t.id, { status, reference: ref }, ago(minAgo));
  if (orderId) db.matches.push({ id: t.id, transaction: t.id, order: orderId, mode: 'auto', validated_by: null, reason: '', validated_at: ago(minAgo) });
}
const D = ['assigned', 'picked_up', 'on_the_way', 'delivered'];
seedOrder(2, 'Chaussures en cuir, pointure 43', 2, D, 'confirmed', 420, 2);
seedOrder(4, 'Boubou brodé + foulard', 3, D, 'confirmed', 380, 3);
seedOrder(1, '2 robes wax taille M', 2, D.slice(0, 3), 'pending', 200, 3);
seedOrder(3, 'Sac à main beige', 3, D.slice(0, 2), 'pending', 150, 4);
seedOrder(5, 'Parfum 100 ml', 2, ['assigned', 'picked_up', 'on_the_way', 'failed'], 'pending', 260, 4);
seedOrder(1, 'Ensemble enfant 4 ans', null, [], 'pending', 40, 3);
seedOrder(2, 'Montre bracelet acier', 4, ['assigned'], 'pending', 25, 2);
db.events.find((e) => e.status === 'failed').note = "Client absent, téléphone éteint à 17h";
seedTx(1, 'T_WAVE_8KQ2M1', 2000, 20, '76 000 33 44', 'matched', 390, 1);
seedTx(2, 'MP251201.1422.C33910', 2500, 25, '70 000 77 88', 'matched', 330, 2);
seedTx(1, 'T_WAVE_9PL4Z7', 2500, 25, '77 000 11 22', 'unidentified', 35);
log(2, 'order.payment_claim_reported', 'Order', 3, { note: 'Payé par Wave vers 14h' }, ago(30));
db.transactions.find((t) => t.provider_reference === 'T_WAVE_9PL4Z7').status = 'to_check';

/* ---------- Helpers ---------- */
let current = null;
const err = (status, detail) => { const e = new Error(detail); e.status = status; throw e; };
const need = (admin) => { if (!current) err(401, 'Non connecté'); if (admin && current.role !== 'admin') err(403, "Réservé à l'administrateur."); };
const fromBody = (body) => (body instanceof FormData ? Object.fromEntries([...body.entries()].map(([k, v]) => [k, v instanceof File ? URL.createObjectURL(v) : v])) : body || {});
const REQUIRED = ['cni', 'carte_grise', 'photo'];
const KIND = { cni: "Carte d'identité", permis: 'Permis de conduire', carte_grise: 'Carte grise', assurance: 'Assurance', photo: "Photo d'identité", autre: 'Autre' };
const userOut = (u) => {
  const { password, ...rest } = u;
  const documents = db.documents.filter((d) => d.driver === u.id).map((d) => ({ ...d, kind_label: KIND[d.kind] }));
  return { ...rest, documents, missing_documents: u.role === 'driver' ? REQUIRED.filter((k) => !documents.some((d) => d.kind === k)) : [] };
};
const cust = (id) => db.customers.find((c) => c.id === Number(id));
const zoneName = (id) => db.zones.find((z) => z.id === id)?.name || '';
const orderFeedbacks = (id) => db.feedbacks.filter((feedback) => feedback.order === id).map((feedback) => ({
  ...feedback,
  category_label: ({ pickup_delay: 'Récupération trop longue', driver_behavior: 'Comportement du livreur', other: 'Autre' })[feedback.category],
}));
const assignedAt = (o) => [...db.events].reverse().find((event) => event.order === o.id && event.status === 'assigned')?.created_at || null;
const pickupOverdue = (o) => o.delivery_status === 'assigned' && assignedAt(o)
  && Date.now() - new Date(assignedAt(o)).getTime() >= 5 * 60 * 1000;
/* Même forme que OrderSerializer : items_amount → products_amount, delivery_zone → delivery_zone_id + nom */
const adminOrderOut = ({ items_amount, delivery_zone, ...o }) => ({
  ...o, products_amount: items_amount, delivery_zone_id: delivery_zone, delivery_zone_name: zoneName(delivery_zone),
  customer_detail: cust(o.customer), events: db.events.filter((e) => e.order === o.id),
  feedbacks: orderFeedbacks(o.id),
  pickup_wait_minutes: o.delivery_status === 'assigned' && assignedAt(o)
    ? Math.max(0, Math.floor((Date.now() - new Date(assignedAt(o)).getTime()) / 60000)) : null,
  pickup_overdue: Boolean(pickupOverdue(o)),
});
const orderOut = (o) => (current.role === 'admin'
  ? adminOrderOut(o)
  : (({ id, items_description, amount, payment_status, delivery_status }) => ({ id, items_description, amount, payment_status, delivery_status, customer_name: cust(o.customer).name, customer_phone: cust(o.customer).phone, customer_address: cust(o.customer).address }))(o));
const trackingOut = (order) => {
  const driver = db.users.find((u) => u.id === order.driver);
  const locationIsLive = driver?.is_available && driver.latitude != null && driver.longitude != null;
  return {
    id: order.id, items_description: order.items_description, delivery_status: order.delivery_status,
    payment_status: order.payment_status, created_at: order.created_at,
    can_cancel: ['created', 'assigned'].includes(order.delivery_status),
    pickup_latitude: order.pickup_latitude ?? null, pickup_longitude: order.pickup_longitude ?? null,
    dropoff_latitude: order.dropoff_latitude ?? null, dropoff_longitude: order.dropoff_longitude ?? null,
    driver_latitude: locationIsLive ? driver.latitude : null, driver_longitude: locationIsLive ? driver.longitude : null,
    driver_location_updated_at: locationIsLive ? driver.location_updated_at || new Date().toISOString() : null,
    pickup_assigned_at: assignedAt(order), feedbacks: orderFeedbacks(order.id),
    live_token: 'demo-track-' + order.id,
    events: db.events.filter((e) => e.order === order.id),
  };
};
const txOut = (t) => ({ ...t, match: db.matches.find((m) => m.transaction === t.id) || null });
const byDate = (k) => (a, b) => (b[k] > a[k] ? 1 : -1);
const link = (t, o, mode, reason) => {
  db.matches.push({ id: t.id, transaction: t.id, order: o.id, mode, validated_by: mode === 'auto' ? null : current.id, reason, validated_at: new Date().toISOString() });
  t.status = 'matched'; o.payment_status = 'confirmed';
  log(mode === 'auto' ? null : current.id, 'payment.matched.' + mode, 'Transaction', t.id, { order: o.id, reason });
};

/* ---------- Routeur ---------- */
function handle(path, method, raw) {
  const body = fromBody(raw);
  const [p, qs] = path.split('?');
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  const seg = p.split('/').filter(Boolean);
  const id = Number(seg[1]);

  if (p === '/auth/login/') {
    const u = db.users.find((x) => x.username === body.username && x.password === body.password && x.is_active);
    if (!u) err(400, 'Identifiants invalides.');
    current = u; return { token: 'demo-' + u.id };
  }
  if (p === '/public/orders/' && method === 'POST') {
    const zone = db.zones.find((z) => z.id === Number(body.delivery_zone) && z.is_active);
    if (!zone) err(400, 'delivery_zone: Choisissez une zone de livraison.');
    const customer = { id: ++db.seq.cust, name: body.customer_name, phone: body.customer_phone, address: body.customer_address };
    db.customers.push(customer);
    const order = {
      id: ++db.seq.order, customer: customer.id, items_description: body.items_description || '',
      amount: zone.fee, items_amount: '0', delivery_zone: zone.id, delivery_fee: zone.fee,
      pickup_name: body.pickup_name, pickup_phone: body.pickup_phone, pickup_address: body.pickup_address,
      pickup_latitude: Number(body.pickup_latitude), pickup_longitude: Number(body.pickup_longitude),
      dropoff_latitude: Number(body.dropoff_latitude), dropoff_longitude: Number(body.dropoff_longitude),
      driver: null, payment_status: 'pending', delivery_status: 'created',
      created_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    db.orders.push(order);
    log(null, 'order.created.public', 'Order', order.id, { amount: String(order.amount), delivery_zone: zone.name });
    return { id: order.id, delivery_zone: zone.name, delivery_fee: zone.fee, amount: zone.fee, delivery_status: 'created', detail: "Commande enregistrée. L'affectation d'un livreur démarre automatiquement." };
  }
  if (p === '/tracking/live/') {
    const trackId = Number(String(body.token || '').replace(/^demo-track-/, ''));
    const order = db.orders.find((o) => o.id === trackId);
    if (!order || body.token !== 'demo-track-' + trackId) err(401, 'Session de suivi invalide.');
    return trackingOut(order);
  }
  if (p === '/tracking/' || p === '/tracking/cancel/' || p === '/tracking/feedback/') {
    const order = db.orders.find((o) => o.id === Number(body.order_id));
    const digits = (value) => String(value || '').replace(/\D/g, '');
    if (!order || digits(cust(order.customer)?.phone) !== digits(body.phone) || !digits(body.phone)) {
      err(404, 'Commande introuvable. Vérifiez le numéro et le téléphone.');
    }
    if (p === '/tracking/cancel/') {
      if (!['created', 'assigned'].includes(order.delivery_status)) err(409, 'La commande ne peut plus être annulée après la récupération du colis.');
      order.driver = null;
      event(order, 'cancelled', null, body.reason);
      return { detail: 'Commande annulée.' };
    }
    if (p === '/tracking/feedback/') {
      const labels = { pickup_delay: 'Récupération trop longue', driver_behavior: 'Comportement du livreur', other: 'Autre' };
      if (!labels[body.category]) err(400, 'Motif de retour invalide.');
      const feedback = { id: ++db.seq.feedback, order: order.id, category: body.category, category_label: labels[body.category], message: body.message || '', created_at: new Date().toISOString() };
      db.feedbacks.push(feedback);
      log(null, 'customer.feedback.submitted', 'Order', order.id, { category: feedback.category, message: feedback.message });
      return { detail: 'Votre retour a été transmis à l’administration.', feedback };
    }
    return trackingOut(order);
  }
  if (seg[0] === 'delivery-zones') {
    // Lecture publique des zones actives ; l'administrateur voit et configure toutes les zones.
    const isAdmin = current?.role === 'admin';
    if (method === 'GET') return (isAdmin ? db.zones : db.zones.filter((z) => z.is_active)).slice().sort((a, b) => a.name.localeCompare(b.name));
    need(true);
    const data = { ...body };
    if (data.name !== undefined) {
      data.name = String(data.name).trim();
      if (!data.name) err(400, 'name: Ce champ ne peut être vide.');
      if (db.zones.some((z) => z.name.toLowerCase() === data.name.toLowerCase() && z.id !== id)) err(400, 'name: Cette zone existe déjà.');
    }
    if (data.fee !== undefined) {
      if (!Number.isInteger(Number(data.fee)) || Number(data.fee) < 2000) err(400, 'fee: Assurez-vous que cette valeur est supérieure ou égale à 2000.');
      data.fee = String(Number(data.fee));
    }
    if (method === 'POST') {
      if (data.name === undefined || data.fee === undefined) err(400, 'Le nom et le tarif sont obligatoires.');
      const z = { id: ++db.seq.zone, is_active: true, ...data };
      db.zones.push(z); log(current.id, 'delivery_zone.created', 'DeliveryZone', z.id, { fee: z.fee }); return z;
    }
    const z = db.zones.find((x) => x.id === id);
    if (!z) err(404, 'Zone introuvable.');
    Object.assign(z, data); log(current.id, 'delivery_zone.updated', 'DeliveryZone', z.id, { fee: z.fee }); return z;
  }

  need(false);
  if (p === '/me/') return userOut(current);

  if (p === '/pickup-location/') {
    need(true);
    if (method === 'GET') return db.pickupLocation || {
      id: null, name: '', phone: '', address: '', latitude: null, longitude: null, configured: false,
    };
    if (method === 'PUT') {
      db.pickupLocation = { id: 1, ...body, configured: true };
      log(current.id, 'pickup_location.updated', 'PickupLocation', 1);
      return db.pickupLocation;
    }
  }

  if (p === '/dashboard/') {
    need(true);
    const sum = (arr, k = 'amount') => arr.reduce((s, x) => s + Number(x[k]), 0);
    const matched = db.transactions.filter((t) => t.status === 'matched');
    const refunds = sum(db.transactions.filter((t) => t.status === 'refunded'));
    const today = new Date().toDateString();
    return {
      confirmed_total: sum(matched), fees: sum(matched, 'fees'), refunds,
      pending_total: sum(db.orders.filter((o) => ['pending', 'to_check'].includes(o.payment_status))),
      net_estimated: sum(matched) - sum(matched, 'fees') - refunds, available_balance: null,
      orders_today: db.orders.filter((o) => new Date(o.created_at).toDateString() === today).length,
      deliveries_in_progress: db.orders.filter((o) => ['assigned', 'picked_up', 'on_the_way'].includes(o.delivery_status)).length,
      transactions_to_check: db.transactions.filter((t) => ['to_check', 'unidentified'].includes(t.status)).length,
    };
  }

  if (seg[0] === 'users') {
    need(true);
    if (method === 'GET') return db.users.map(userOut);
    const m = (body.matricule || '').trim().toUpperCase();
    if (m && db.users.some((u) => u.matricule === m && u.id !== id)) err(400, 'matricule: Ce numéro de matricule est déjà attribué à un autre livreur.');
    if (method === 'POST') {
      if (db.users.some((u) => u.username === body.username)) err(400, "username: Un utilisateur avec ce nom d'utilisateur existe déjà.");
      const u = { id: ++db.seq.user, is_active: true, last_name: '', phone: '', ...body, matricule: m };
      db.users.push(u); return userOut(u);
    }
    const u = db.users.find((x) => x.id === id);
    Object.assign(u, body, body.matricule !== undefined ? { matricule: m } : {});
    if (body.is_active === false) log(current.id, 'user.deactivated', 'User', u.id);
    return userOut(u);
  }

  if (seg[0] === 'driver-documents') {
    need(true);
    if (method === 'POST') {
      const d = { id: ++db.seq.doc, driver: Number(body.driver), kind: body.kind, number: body.number || '', expires_on: body.expires_on || null, file: body.file, created_at: new Date().toISOString() };
      db.documents.push(d); log(current.id, 'driver_document.added', 'User', d.driver, { kind: d.kind }); return d;
    }
    const d = db.documents.find((x) => x.id === id);
    if (method === 'DELETE') { db.documents = db.documents.filter((x) => x !== d); log(current.id, 'driver_document.deleted', 'User', d.driver, { kind: d.kind }); return null; }
    Object.assign(d, body); return d;
  }

  if (seg[0] === 'customers') {
    need(true);
    if (method === 'GET') return [...db.customers].reverse();
    const c = { id: ++db.seq.cust, ...body }; db.customers.push(c); return c;
  }

  if (seg[0] === 'merchant-accounts') {
    if (method === 'GET') return current.role === 'admin' ? db.accounts : db.accounts.filter((a) => a.is_active);
    need(true);
    const data = { ...body }; if (data.is_active !== undefined) data.is_active = data.is_active === true || data.is_active === 'true';
    if (method === 'POST') { const a = { id: ++db.seq.acc, is_active: true, qr_image: '', ...data }; db.accounts.push(a); return a; }
    const a = db.accounts.find((x) => x.id === id); Object.assign(a, data);
    log(current.id, 'merchant_account.updated', 'MerchantAccount', a.id); return a;
  }

  if (seg[0] === 'orders') {
    const mine = current.role === 'admin' ? db.orders : db.orders.filter((o) => o.driver === current.id);
    if (method === 'GET' && !seg[1]) return [...mine].sort(byDate('created_at')).map(orderOut);
    const o = seg[1] && mine.find((x) => x.id === id);
    if (seg[1] && !o) err(404, 'Commande introuvable.');
    if (seg[2] === 'delivery-status') { event(o, body.status, current.id, body.note || '', null, body.proof || ''); o.updated_at = new Date().toISOString(); return orderOut(o); }
    if (seg[2] === 'payment-claim') { log(current.id, 'order.payment_claim_reported', 'Order', o.id, { note: body.note || '' }); return { detail: "Signalement enregistré. Le paiement reste à vérifier par l'administrateur." }; }
    if (seg[2] === 'refuse') {
      if (current.role !== 'driver') err(403, 'Cette fonction est réservée aux livreurs.');
      if (o.delivery_status !== 'assigned') err(409, 'Vous ne pouvez refuser la mission qu’avant la récupération du colis.');
      if (!String(body.reason || '').trim()) err(400, 'Un motif de refus est obligatoire.');
      o.driver = null;
      event(o, 'created', current.id, body.reason.trim());
      log(current.id, 'delivery.order.released.driver', 'Order', o.id, { reason: body.reason.trim() });
      return { detail: `Commande #${o.id} refusée. Elle est remise en recherche de livreur.` };
    }
    need(true);
    if (seg[2] === 'release') {
      if (!pickupOverdue(o)) err(409, 'La commande peut être libérée après 5 minutes sans récupération.');
      if (!String(body.reason || '').trim()) err(400, 'Un motif de libération est obligatoire.');
      const previousDriver = o.driver;
      o.driver = null;
      event(o, 'created', current.id, body.reason.trim());
      log(current.id, 'delivery.order.released.admin', 'Order', o.id, { driver: previousDriver, reason: body.reason.trim() });
      return { detail: `Commande #${o.id} libérée et remise en recherche de livreur.` };
    }
    if (method === 'POST') {
      const location = db.pickupLocation;
      if (!body.driver && !location?.configured) err(400, 'pickup_location: Configurez le point de collecte avant de créer une commande sans livreur.');
      const zone = db.zones.find((z) => z.id === Number(body.delivery_zone) && z.is_active);
      if (!zone) err(400, 'delivery_zone: Choisissez une zone de livraison.');
      const n = {
        id: ++db.seq.order,
        customer: Number(body.customer),
        items_description: body.items_description || '',
        // Comme côté serveur : le montant QR est le tarif de la zone, figé sur la commande.
        items_amount: '0',
        delivery_zone: zone.id,
        delivery_fee: zone.fee,
        amount: zone.fee,
        driver: body.driver ? Number(body.driver) : null,
        pickup_name: location?.name || '',
        pickup_phone: location?.phone || '',
        pickup_address: location?.address || '',
        pickup_latitude: location?.latitude ?? null,
        pickup_longitude: location?.longitude ?? null,
        payment_status: 'pending',
        delivery_status: 'created',
        created_by: current.id,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.orders.push(n); log(current.id, 'order.created', 'Order', n.id, { amount: n.amount });
      if (n.driver) event(n, 'assigned', current.id);
      return orderOut(n);
    }
    const before = o.driver; o.driver = body.driver ? Number(body.driver) : null;
    if (o.driver && o.driver !== before) event(o, 'assigned', current.id);
    log(current.id, 'order.updated', 'Order', o.id); return orderOut(o);
  }

  if (seg[0] === 'transactions') {
    need(true);
    if (method === 'GET') return db.transactions.filter((t) => !q.status || t.status === q.status).sort(byDate('received_at')).map(txOut);
    if (seg[1] === 'import') {
      const dup = db.transactions.find((t) => t.merchant_account === Number(body.merchant_account) && t.provider_reference === body.provider_reference);
      if (dup) return { ...txOut(dup), duplicate: true };
      const t = { id: ++db.seq.tx, merchant_account: Number(body.merchant_account), provider_reference: body.provider_reference, amount: String(body.amount), fees: String(body.fees || 0), received_at: body.received_at, payer_phone: body.payer_phone || '', status: 'pending', created_at: new Date().toISOString() };
      db.transactions.push(t);
      const c = db.orders.filter((o) => o.payment_status === 'pending' && Number(o.amount) === Number(t.amount));
      if (c.length === 1) link(t, c[0], 'auto', '');
      else if (c.length > 1) { t.status = 'to_check'; c.forEach((o) => { o.payment_status = 'to_check'; }); }
      else t.status = 'unidentified';
      log(current.id, 'transaction.recorded', 'Transaction', t.id, { status: t.status, reference: t.provider_reference });
      return { ...txOut(t), duplicate: false };
    }
    if (seg[2] === 'match') {
      const t = db.transactions.find((x) => x.id === id); const o = db.orders.find((x) => x.id === Number(body.order));
      if (!String(body.reason || '').trim()) err(400, 'Un motif est obligatoire pour un rapprochement manuel.');
      if (!['to_check', 'unidentified', 'pending'].includes(t.status)) err(400, 'Cette transaction est déjà traitée.');
      if (o.payment_status === 'confirmed') err(400, 'Cette commande est déjà payée.');
      if (Number(t.amount) !== Number(o.amount)) err(400, 'Montant différent : paiements partiels/excédentaires à traiter à part.');
      link(t, o, 'manual', body.reason);
      if (!db.transactions.some((x) => x.status === 'to_check' && Number(x.amount) === Number(t.amount)))
        db.orders.filter((x) => x.payment_status === 'to_check' && Number(x.amount) === Number(t.amount)).forEach((x) => { x.payment_status = 'pending'; });
      return txOut(t);
    }
  }

  if (seg[0] === 'audit-logs') { need(true); return db.logs; }
  err(404, 'Introuvable');
}

export async function demoApi(path, { method = 'GET', body } = {}) {
  await new Promise((r) => setTimeout(r, 120)); // petite latence réaliste
  return JSON.parse(JSON.stringify(handle(path, method, body) ?? null));
}
export const demoLogout = () => { current = null; };
