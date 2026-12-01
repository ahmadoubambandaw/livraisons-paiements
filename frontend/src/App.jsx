import { useCallback, useEffect, useState } from 'react';
import { api, token } from './api';

const F = (n) => Number(n || 0).toLocaleString('fr-FR') + ' F';
const L = {
  pending: 'En attente', confirmed: 'Confirmé', matched: 'Confirmé', to_check: 'À vérifier',
  unidentified: 'Non identifié', failed: 'Échoué', refunded: 'Remboursé', created: 'Créée',
  assigned: 'Attribuée', picked_up: 'Récupérée', on_the_way: 'En route', delivered: 'Livrée',
};
const Badge = ({ s }) => <span className={'badge ' + s}>{L[s] || s}</span>;

function useLoad(path) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api(path).then(setData).catch((e) => setErr(e.message)), [path]);
  useEffect(() => { load(); }, [load]);
  return [data, load, err];
}

function Login({ onDone }) {
  const [f, setF] = useState({ username: '', password: '' });
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/auth/login/', { method: 'POST', body: f });
      localStorage.setItem('token', r.token);
      onDone();
    } catch { setErr('Identifiants invalides.'); }
  };
  return (
    <main><form className="card col" onSubmit={submit}>
      <h2>Connexion</h2>
      <input placeholder="Nom d'utilisateur" onChange={(e) => setF({ ...f, username: e.target.value })} />
      <input type="password" placeholder="Mot de passe" onChange={(e) => setF({ ...f, password: e.target.value })} />
      <button>Se connecter</button><span className="err">{err}</span>
    </form></main>
  );
}

function Dashboard() {
  const [d, , err] = useLoad('/dashboard/');
  if (err) return <p className="err">{err}</p>;
  if (!d) return <p>Chargement…</p>;
  const k = [
    ['Encaissé confirmé', F(d.confirmed_total)], ['En attente', F(d.pending_total)], ['Frais', F(d.fees)],
    ['Remboursements', F(d.refunds)], ['Net estimé', F(d.net_estimated)],
    ['Commandes du jour', d.orders_today], ['Livraisons en cours', d.deliveries_in_progress],
    ['Transactions à vérifier', d.transactions_to_check],
  ];
  return (
    <>
      <div className="grid">{k.map(([t, v]) => <div className="card kpi" key={t}><span className="muted">{t}</span><b>{v}</b></div>)}</div>
      <p className="muted">Solde disponible : non affiché (indisponible tant que le prestataire ne le fournit pas).</p>
    </>
  );
}

function Orders() {
  const [orders, reload] = useLoad('/orders/');
  const [users] = useLoad('/users/');
  const empty = { name: '', phone: '', address: '', items: '', amount: '', driver: '' };
  const [f, setF] = useState(empty);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    try {
      const c = await api('/customers/', { method: 'POST', body: { name: f.name, phone: f.phone, address: f.address } });
      await api('/orders/', { method: 'POST', body: { customer: c.id, items_description: f.items, amount: f.amount, driver: f.driver || null } });
      setF(empty); setErr(''); reload();
    } catch (x) { setErr(x.message); }
  };
  const assign = async (o, driver) => { await api(`/orders/${o.id}/`, { method: 'PATCH', body: { driver: driver || null } }); reload(); };
  return (
    <>
      <form className="card col" onSubmit={submit}>
        <b>Nouvelle commande</b>
        <input required placeholder="Nom du client" value={f.name} onChange={set('name')} />
        <input required placeholder="Téléphone" value={f.phone} onChange={set('phone')} />
        <input required placeholder="Adresse" value={f.address} onChange={set('address')} />
        <textarea required placeholder="Détail de la commande" value={f.items} onChange={set('items')} />
        <input required type="number" min="1" placeholder="Montant (FCFA)" value={f.amount} onChange={set('amount')} />
        <select value={f.driver} onChange={set('driver')}>
          <option value="">Livreur (à attribuer)</option>
          {(users || []).filter((u) => u.role === 'driver' && u.is_active).map((u) => <option key={u.id} value={u.id}>{u.first_name || u.username}</option>)}
        </select>
        <button>Créer la commande</button><span className="err">{err}</span>
      </form>
      {(orders || []).map((o) => (
        <div className="card" key={o.id}>
          <b>#{o.id} · {o.customer_detail.name}</b> — {F(o.amount)}
          <div className="muted">{o.customer_detail.address} · {o.customer_detail.phone}</div>
          <div className="row"><Badge s={o.payment_status} /><Badge s={o.delivery_status} />
            <select value={o.driver || ''} onChange={(e) => assign(o, e.target.value)}>
              <option value="">Sans livreur</option>
              {(users || []).filter((u) => u.role === 'driver' && u.is_active).map((u) => <option key={u.id} value={u.id}>{u.first_name || u.username}</option>)}
            </select></div>
        </div>
      ))}
    </>
  );
}

function MatchForm({ tx, orders, done }) {
  const options = orders.filter((o) => ['pending', 'to_check'].includes(o.payment_status) && Number(o.amount) === Number(tx.amount));
  const [order, setOrder] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const go = async (e) => {
    e.preventDefault();
    try { await api(`/transactions/${tx.id}/match/`, { method: 'POST', body: { order, reason } }); done(); }
    catch (x) { setErr(x.message); }
  };
  return (
    <form className="row" onSubmit={go}>
      <select required value={order} onChange={(e) => setOrder(e.target.value)}>
        <option value="">Commande de {F(tx.amount)}…</option>
        {options.map((o) => <option key={o.id} value={o.id}>#{o.id} {o.customer_detail.name}</option>)}
      </select>
      <input required placeholder="Motif (obligatoire)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button>Valider</button><span className="err">{err}</span>
    </form>
  );
}

function Transactions() {
  const [txs, reload] = useLoad('/transactions/');
  const [orders, reloadOrders] = useLoad('/orders/');
  const [accounts] = useLoad('/merchant-accounts/');
  const [f, setF] = useState({ merchant_account: '', provider_reference: '', amount: '', fees: '0', when: new Date().toISOString().slice(0, 16) });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const refresh = () => { reload(); reloadOrders(); };
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api('/transactions/import/', { method: 'POST', body: {
        merchant_account: f.merchant_account, provider_reference: f.provider_reference,
        amount: f.amount, fees: f.fees, received_at: new Date(f.when).toISOString() } });
      setErr(''); refresh();
    } catch (x) { setErr(x.message); }
  };
  return (
    <>
      <form className="card col" onSubmit={submit}>
        <b>Importer une transaction (source fiable uniquement)</b>
        <select required value={f.merchant_account} onChange={set('merchant_account')}>
          <option value="">Compte marchand…</option>
          {(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.provider} — {a.label}</option>)}
        </select>
        <input required placeholder="Référence du prestataire" value={f.provider_reference} onChange={set('provider_reference')} />
        <input required type="number" min="1" placeholder="Montant reçu" value={f.amount} onChange={set('amount')} />
        <input type="number" min="0" placeholder="Frais" value={f.fees} onChange={set('fees')} />
        <input required type="datetime-local" value={f.when} onChange={set('when')} />
        <button>Importer</button><span className="err">{err}</span>
      </form>
      {(txs || []).map((t) => (
        <div className="card" key={t.id}>
          <b>{t.provider_reference}</b> — {F(t.amount)} <Badge s={t.status} />
          <div className="muted">{new Date(t.received_at).toLocaleString('fr-FR')}{t.match ? ` · commande #${t.match.order} (${t.match.mode})` : ''}</div>
          {['to_check', 'unidentified'].includes(t.status) && orders && <MatchForm tx={t} orders={orders} done={refresh} />}
        </div>
      ))}
    </>
  );
}

function Team() {
  const [users, reload] = useLoad('/users/');
  const empty = { first_name: '', username: '', phone: '', password: '' };
  const [f, setF] = useState(empty);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    try { await api('/users/', { method: 'POST', body: { ...f, role: 'driver' } }); setF(empty); setErr(''); reload(); }
    catch (x) { setErr(x.message); }
  };
  const toggle = async (u) => { await api(`/users/${u.id}/`, { method: 'PATCH', body: { is_active: !u.is_active } }); reload(); };
  return (
    <>
      <form className="card col" onSubmit={submit}>
        <b>Nouveau livreur</b>
        <input required placeholder="Nom complet" value={f.first_name} onChange={set('first_name')} />
        <input required placeholder="Identifiant" value={f.username} onChange={set('username')} />
        <input placeholder="Téléphone" value={f.phone} onChange={set('phone')} />
        <input required type="password" placeholder="Mot de passe" value={f.password} onChange={set('password')} />
        <button>Créer le livreur</button><span className="err">{err}</span>
      </form>
      {(users || []).filter((u) => u.role === 'driver').map((u) => (
        <div className="card row" key={u.id}><b>{u.first_name || u.username}</b><span className="muted">{u.phone}</span>
          <Badge s={u.is_active ? 'confirmed' : 'failed'} />
          <button className="ghost" onClick={() => toggle(u)}>{u.is_active ? 'Désactiver' : 'Réactiver'}</button></div>
      ))}
    </>
  );
}

function Accounts() {
  const [accounts, reload] = useLoad('/merchant-accounts/');
  const [f, setF] = useState({ provider: 'wave', label: '', merchant_reference: '' });
  const [file, setFile] = useState(null);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, v));
    if (file) fd.append('qr_image', file);
    try { await api('/merchant-accounts/', { method: 'POST', body: fd }); setErr(''); setFile(null); e.target.reset(); reload(); }
    catch (x) { setErr(x.message); }
  };
  const toggle = async (a) => { await api(`/merchant-accounts/${a.id}/`, { method: 'PATCH', body: { is_active: !a.is_active } }); reload(); };
  return (
    <>
      <form className="card col" onSubmit={submit}>
        <b>Nouveau compte marchand (QR fixe)</b>
        <select value={f.provider} onChange={set('provider')}><option value="wave">Wave</option><option value="orange_money">Orange Money</option></select>
        <input required placeholder="Libellé" onChange={set('label')} />
        <input placeholder="Référence marchand" onChange={set('merchant_reference')} />
        <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files[0])} />
        <button>Enregistrer</button><span className="err">{err}</span>
      </form>
      {(accounts || []).map((a) => (
        <div className="card" key={a.id}>
          <div className="row"><b>{a.provider === 'wave' ? 'Wave' : 'Orange Money'} — {a.label}</b><Badge s={a.is_active ? 'confirmed' : 'failed'} />
            <button className="ghost" onClick={() => toggle(a)}>{a.is_active ? 'Désactiver' : 'Activer'}</button></div>
          {a.qr_image && <img className="qr" src={a.qr_image} alt="QR" />}
        </div>
      ))}
    </>
  );
}

function DriverView() {
  const [orders, reload] = useLoad('/orders/');
  const [accounts] = useLoad('/merchant-accounts/');
  const [msg, setMsg] = useState('');
  const step = async (o, status) => { await api(`/orders/${o.id}/delivery-status/`, { method: 'POST', body: { status } }); reload(); };
  const claim = async (o) => { const r = await api(`/orders/${o.id}/payment-claim/`, { method: 'POST', body: {} }); setMsg(r.detail); };
  const steps = [['picked_up', 'Récupéré'], ['on_the_way', 'En route'], ['delivered', 'Livré'], ['failed', 'Échec']];
  return (
    <>
      <h3>Mes missions</h3>
      {msg && <p className="muted">{msg}</p>}
      {(orders || []).map((o) => (
        <div className="card" key={o.id}>
          <b>#{o.id} · {o.customer_name}</b> — à payer : {F(o.amount)}
          <div>{o.customer_address} · <a href={'tel:' + o.customer_phone}>{o.customer_phone}</a></div>
          <div className="muted">{o.items_description}</div>
          <div className="row"><Badge s={o.payment_status} /><Badge s={o.delivery_status} /></div>
          <div className="row">
            {steps.map(([s, label]) => <button key={s} className={o.delivery_status === s ? 'on' : 'ghost'} onClick={() => step(o, s)}>{label}</button>)}
            <button className="ghost" onClick={() => claim(o)}>Le client dit avoir payé</button>
          </div>
        </div>
      ))}
      <h3>QR code de paiement</h3>
      <p className="muted">Le client paie directement l'entreprise. Ne jamais encaisser d'argent.</p>
      {(accounts || []).map((a) => (
        <div className="card" key={a.id}><b>{a.provider === 'wave' ? 'Wave' : 'Orange Money'} — {a.label}</b><br />
          {a.qr_image ? <img className="qr" src={a.qr_image} alt="QR marchand" /> : <span className="muted">QR non configuré</span>}</div>
      ))}
    </>
  );
}

export default function App() {
  const [me, setMe] = useState(null);
  const [tab, setTab] = useState('dash');
  const [ready, setReady] = useState(false);
  const boot = useCallback(() => {
    if (!token()) return setReady(true);
    api('/me/').then(setMe).catch(() => localStorage.removeItem('token')).finally(() => setReady(true));
  }, []);
  useEffect(boot, [boot]);
  if (!ready) return null;
  if (!me) return <Login onDone={() => { setReady(false); boot(); }} />;
  const out = () => { localStorage.removeItem('token'); setMe(null); };
  const tabs = [['dash', 'Tableau de bord'], ['orders', 'Commandes'], ['tx', 'Transactions'], ['team', 'Livreurs'], ['acc', 'Comptes marchands']];
  return (
    <>
      <header><b>Livraisons</b><span>{me.first_name || me.username} <button className="ghost" onClick={out}>Quitter</button></span></header>
      {me.role === 'admin' && <nav>{tabs.map(([k, t]) => <button key={k} className={tab === k ? 'on' : 'ghost'} onClick={() => setTab(k)}>{t}</button>)}</nav>}
      <main>
        {me.role !== 'admin' ? <DriverView /> : tab === 'dash' ? <Dashboard /> : tab === 'orders' ? <Orders /> : tab === 'tx' ? <Transactions /> : tab === 'team' ? <Team /> : <Accounts />}
      </main>
    </>
  );
}
