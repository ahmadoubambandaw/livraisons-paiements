import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Phone, MapPin, Package } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, money, dateTime, userName, Badge, Rail, Chips, Drawer, Field, Empty, Skeleton, ErrorNote, LABELS, Avatar, Steps, PageHead } from '../ui';

const DELIVERY = [['all', 'Toutes'], ['created', 'Sans livreur'], ['assigned', 'Attribuées'], ['picked_up', 'Récupérées'], ['on_the_way', 'En route'], ['delivered', 'Livrées'], ['failed', 'Échecs']];

function NewOrder({ open, onClose, drivers, customers, done }) {
  const empty = { phone: '', name: '', address: '', items: '', amount: '', driver: '' };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const known = (customers || []).find((c) => f.phone && c.phone.replace(/\s/g, '') === f.phone.replace(/\s/g, ''));
  useEffect(() => { if (known) setF((x) => ({ ...x, name: x.name || known.name, address: x.address || known.address })); }, [known?.id]);
  useEffect(() => { if (!open) { setF(empty); setErr(''); } }, [open]);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const c = known && known.name === f.name && known.address === f.address ? known
        : await api('/customers/', { method: 'POST', body: { name: f.name, phone: f.phone, address: f.address } });
      const o = await api('/orders/', { method: 'POST', body: { customer: c.id, items_description: f.items, amount: f.amount, driver: f.driver || null } });
      toast(`Commande #${o.id} créée${f.driver ? ' et attribuée' : ''}`);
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
          <Field label="Adresse de livraison" hint="Quartier, repère, étage : tout ce qui aide le livreur."><textarea required rows={2} value={f.address} onChange={set('address')} /></Field>
        </fieldset>
        <fieldset><legend>Commande</legend>
          <Field label="Articles"><textarea required rows={2} value={f.items} onChange={set('items')} placeholder="2 robes wax taille M" /></Field>
          <Field label="Montant à payer (FCFA)"><input required type="number" min="1" inputMode="numeric" value={f.amount} onChange={set('amount')} /></Field>
          <Field label="Livreur" hint="Vous pourrez l'attribuer plus tard.">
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

function OrderDetail({ order, onClose, drivers, byId, txs, accounts, done }) {
  const toast = useToast();
  if (!order) return null;
  const c = order.customer_detail;
  const tx = (txs || []).find((t) => t.match?.order === order.id);
  const acc = tx && (accounts || []).find((a) => a.id === tx.merchant_account);
  const assign = async (driver) => {
    await api(`/orders/${order.id}/`, { method: 'PATCH', body: { driver: driver || null } });
    toast(driver ? `Attribuée à ${userName(byId[driver])}` : 'Livreur retiré'); done();
  };
  const fees = tx ? Number(tx.fees) : 0;
  return (
    <Drawer open onClose={onClose} title={`Commande #${order.id}`} wide>
      <div className="detail">
        <section className="sheet">
          <div className="sheet-head"><Badge s={order.delivery_status} /><Badge s={order.payment_status} /></div>
          <div className="who">
            <Avatar u={{ first_name: c.name }} size={46} />
            <div><b>{c.name}</b><a href={'tel:' + c.phone}>{c.phone}</a></div>
          </div>
          <div className="spot"><span className="spot-ico"><MapPin size={20} /></span>
            <div><b>Point de livraison</b><span>{c.address}</span></div></div>
          <div className="note"><Package size={15} />{order.items_description}</div>
          <dl className="bill">
            <div><dt>Montant de la commande</dt><dd>{money(order.amount)}</dd></div>
            {tx && <div><dt>Frais {acc ? (acc.provider === 'wave' ? 'Wave' : 'Orange Money') : 'prestataire'}</dt><dd className="neg">− {money(fees)}</dd></div>}
            <div className="total"><dt>{tx ? 'Net encaissé' : 'À encaisser par QR'}</dt><dd>{money(Number(order.amount) - fees)}</dd></div>
          </dl>
          {tx ? <p className="paid">{acc ? (acc.provider === 'wave' ? 'Wave' : 'Orange Money') : 'Paiement'} · reçu le {dateTime(tx.received_at)} · réf. {tx.provider_reference}{tx.match.mode === 'manual' ? ` · rapprochement manuel : ${tx.match.reason}` : ''}</p>
            : <p className="unpaid">Aucun paiement rapproché pour l'instant. La commande passera en « Payée » dès qu'une transaction correspondante sera importée.</p>}
        </section>

        <section className="sheet">
          <h3>Livreur</h3>
          <select value={order.driver || ''} onChange={(e) => assign(e.target.value)} disabled={order.delivery_status === 'delivered'}>
            <option value="">Aucun livreur</option>
            {drivers.map((u) => <option key={u.id} value={u.id}>{userName(u)}{u.matricule ? ` · ${u.matricule}` : ''}</option>)}
          </select>
        </section>

        <section className="sheet">
          <h3>Suivi de la course</h3>
          <Steps status={order.delivery_status} events={order.events} createdAt={order.created_at} byId={byId} />
        </section>
      </div>
    </Drawer>
  );
}

export default function Orders({ params = {}, setParams }) {
  const [orders, reload, err] = useLoad('/orders/');
  const [users] = useLoad('/users/');
  const [customers, reloadCustomers] = useLoad('/customers/');
  const [txs] = useLoad('/transactions/');
  const [accounts] = useLoad('/merchant-accounts/');
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const delivery = params.delivery || 'all';
  const payment = params.payment || 'all';
  const [driver, setDriver] = useState('');

  const drivers = (users || []).filter((u) => u.role === 'driver' && u.is_active);
  const byId = Object.fromEntries((users || []).map((u) => [u.id, u]));
  const counts = useMemo(() => Object.fromEntries(DELIVERY.map(([k]) => [k, (orders || []).filter((o) => k === 'all' || o.delivery_status === k).length])), [orders]);
  const list = (orders || []).filter((o) =>
    (delivery === 'all' || o.delivery_status === delivery)
    && (payment === 'all' || (payment === 'pending' ? o.payment_status !== 'confirmed' : o.payment_status === payment))
    && (!driver || String(o.driver) === driver)
    && (!q || `${o.id} ${o.customer_detail.name} ${o.customer_detail.phone} ${o.customer_detail.address}`.toLowerCase().includes(q.toLowerCase())));
  const open = orders?.find((o) => o.id === params.open);
  const refresh = () => { reload(); reloadCustomers(); };

  return (
    <div className="page">
      <PageHead tag="Commandes" title="Chaque commande," accent="du comptoir à la porte">
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={18} />Nouvelle commande</button>
      </PageHead>
      <Chips value={delivery} onChange={(v) => setParams({ ...params, delivery: v })} options={DELIVERY.map(([k, l]) => [k, l, counts[k]])} />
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
        orders.length === 0 ? <Empty title="Aucune commande" text="Créez la première commande pour l'attribuer à un livreur." action={<button className="btn primary" onClick={() => setCreating(true)}>Nouvelle commande</button>} />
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
                  <td><Rail status={o.delivery_status} compact /><small>{LABELS[o.delivery_status]}</small></td>
                  <td>{o.driver ? userName(byId[o.driver]) : <span className="muted">À attribuer</span>}</td>
                  <td><Badge s={o.payment_status} /></td>
                  <td className="r amount">{money(o.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NewOrder open={creating} onClose={() => setCreating(false)} drivers={drivers} customers={customers} done={refresh} />
      <OrderDetail order={open} onClose={() => setParams({ ...params, open: undefined })} drivers={drivers} byId={byId} txs={txs} accounts={accounts} done={reload} />
    </div>
  );
}
