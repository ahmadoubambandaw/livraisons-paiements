import { useEffect, useState } from 'react';
import { Download, Search, Link2 } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, money, dateTime, Badge, Provider, Chips, Drawer, Field, Empty, Skeleton, ErrorNote } from '../ui';

const STATUS = [['all', 'Toutes'], ['to_check', 'À vérifier'], ['unidentified', 'Non identifiées'], ['matched', 'Rapprochées'], ['pending', 'En attente'], ['failed', 'Échouées'], ['refunded', 'Remboursées']];

function ImportTx({ open, onClose, accounts, done }) {
  const init = () => ({ merchant_account: accounts?.find((a) => a.is_active)?.id || '', provider_reference: '', amount: '', fees: '0', payer_phone: '', when: new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) });
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  useEffect(() => { if (open) { setF(init()); setErr(''); } }, [open]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await api('/transactions/import/', { method: 'POST', body: {
        merchant_account: f.merchant_account, provider_reference: f.provider_reference.trim(), amount: f.amount,
        fees: f.fees || 0, payer_phone: f.payer_phone, received_at: new Date(f.when).toISOString() } });
      if (r.duplicate) toast('Cette référence existe déjà : rien n\'a été ajouté.', 'warn');
      else toast(r.status === 'matched' ? `Transaction importée et rapprochée automatiquement avec la commande #${r.match.order}` : 'Transaction importée. Elle est à rapprocher.');
      done(); onClose();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <Drawer open={open} onClose={onClose} title="Importer une transaction"
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" form="imp" disabled={busy}>{busy ? 'Import…' : 'Importer'}</button></>}>
      <form id="imp" className="form" onSubmit={submit}>
        <p className="notice">Recopiez uniquement depuis le relevé Wave Business ou Orange Money. Une capture d'écran envoyée par un client n'est pas une preuve.</p>
        <Field label="Compte marchand">
          <select required value={f.merchant_account} onChange={set('merchant_account')}>
            <option value="">Choisir…</option>
            {(accounts || []).filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.provider === 'wave' ? 'Wave' : 'Orange Money'} · {a.label}</option>)}
          </select>
        </Field>
        <Field label="Référence de la transaction" hint="Identifiant unique donné par le prestataire."><input required value={f.provider_reference} onChange={set('provider_reference')} /></Field>
        <div className="two">
          <Field label="Montant reçu (FCFA)"><input required type="number" min="1" inputMode="numeric" value={f.amount} onChange={set('amount')} /></Field>
          <Field label="Frais (FCFA)"><input type="number" min="0" inputMode="numeric" value={f.fees} onChange={set('fees')} /></Field>
        </div>
        <Field label="Téléphone du payeur" hint="Facultatif, aide au rapprochement."><input inputMode="tel" value={f.payer_phone} onChange={set('payer_phone')} /></Field>
        <Field label="Date et heure de réception"><input required type="datetime-local" value={f.when} onChange={set('when')} /></Field>
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

function MatchTx({ tx, orders, onClose, done }) {
  const [order, setOrder] = useState('');
  const [reason, setReason] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  useEffect(() => { setOrder(''); setReason(''); setErr(''); setShowAll(false); }, [tx?.id]);
  if (!tx) return null;
  const open = (orders || []).filter((o) => ['pending', 'to_check'].includes(o.payment_status));
  const same = open.filter((o) => Number(o.amount) === Number(tx.amount));
  const phone = (p) => (p || '').replace(/\D/g, '').slice(-9);
  const list = (showAll ? open : same).sort((a, b) => (phone(b.customer_detail.phone) === phone(tx.payer_phone)) - (phone(a.customer_detail.phone) === phone(tx.payer_phone)));
  const submit = async (e) => {
    e.preventDefault();
    try { await api(`/transactions/${tx.id}/match/`, { method: 'POST', body: { order, reason } }); toast(`Transaction rapprochée avec la commande #${order}`); done(); onClose(); }
    catch (x) { setErr(x.message); }
  };
  return (
    <Drawer open onClose={onClose} title="Rapprocher la transaction"
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" form="match" disabled={!order}>Rapprocher</button></>}>
      <form id="match" className="form" onSubmit={submit}>
        <div className="tx-sum"><Provider p={tx.merchant_account_provider} /><b className="amount big">{money(tx.amount)}</b>
          <span className="muted">{tx.provider_reference} · {dateTime(tx.received_at)}{tx.payer_phone && ` · ${tx.payer_phone}`}</span></div>
        <fieldset><legend>Commande correspondante</legend>
          {list.length === 0 ? <p className="muted">Aucune commande non payée de {money(tx.amount)}.</p> : (
            <div className="pick">
              {list.map((o) => (
                <label key={o.id} className={'pick-item' + (String(order) === String(o.id) ? ' on' : '')}>
                  <input type="radio" name="o" value={o.id} checked={String(order) === String(o.id)} onChange={(e) => setOrder(e.target.value)} />
                  <span><b>#{o.id} {o.customer_detail.name}</b><small>{o.customer_detail.phone} · {dateTime(o.created_at)}</small></span>
                  <span className="amount">{money(o.amount)}</span>
                  {phone(o.customer_detail.phone) === phone(tx.payer_phone) && <Badge s="confirmed">Même téléphone</Badge>}
                </label>
              ))}
            </div>
          )}
          <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Afficher aussi les commandes d'un autre montant</label>
        </fieldset>
        <Field label="Motif du rapprochement manuel" hint="Obligatoire. Enregistré dans le journal."><textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Client confirmé par téléphone, même montant" /></Field>
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

export default function Transactions() {
  const [txs, reload, err] = useLoad('/transactions/');
  const [orders, reloadOrders] = useLoad('/orders/');
  const [accounts] = useLoad('/merchant-accounts/');
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(false);
  const [matching, setMatching] = useState(null);
  const acc = Object.fromEntries((accounts || []).map((a) => [a.id, a]));
  const refresh = () => { reload(); reloadOrders(); };
  const count = (k) => (txs || []).filter((t) => k === 'all' || t.status === k).length;
  const list = (txs || []).filter((t) => (status === 'all' || t.status === status) && (!q || t.provider_reference.toLowerCase().includes(q.toLowerCase()) || (t.payer_phone || '').includes(q)));
  const toCheck = count('to_check') + count('unidentified');
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Transactions</h1><p className="muted">{toCheck ? `${toCheck} paiement(s) reçu(s) attendent un rapprochement` : 'Tous les paiements reçus sont rapprochés'}</p></div>
        <button className="btn primary" onClick={() => setImporting(true)}><Download size={18} />Importer une transaction</button>
      </div>
      <Chips value={status} onChange={setStatus} options={STATUS.map(([k, l]) => [k, l, count(k)]).filter(([k, , n]) => k === 'all' || n > 0 || k === 'to_check')} />
      <div className="toolbar"><label className="search"><Search size={16} /><input placeholder="Référence ou téléphone du payeur" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" /></label></div>
      <ErrorNote>{err}</ErrorNote>
      {!txs ? <Skeleton /> : list.length === 0 ? (
        txs.length === 0 ? <Empty title="Aucune transaction" text="Importez les paiements reçus sur vos comptes Wave et Orange Money pour les rapprocher des commandes." action={<button className="btn primary" onClick={() => setImporting(true)}>Importer une transaction</button>} />
          : <Empty icon={Search} title="Aucune transaction ne correspond" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Reçue</th><th>Compte</th><th>Référence</th><th>Statut</th><th>Commande</th><th className="r">Montant</th></tr></thead>
            <tbody>
              {list.map((t) => {
                const a = acc[t.merchant_account];
                const needs = ['to_check', 'unidentified'].includes(t.status);
                return (
                  <tr key={t.id} className={needs ? 'flag' : ''}>
                    <td>{dateTime(t.received_at)}</td>
                    <td>{a && <Provider p={a.provider} />}</td>
                    <td><b>{t.provider_reference}</b>{t.payer_phone && <small>{t.payer_phone}</small>}</td>
                    <td><Badge s={t.status} /></td>
                    <td>{t.match ? `#${t.match.order}` : needs ? <button className="btn small primary" onClick={() => setMatching({ ...t, merchant_account_provider: a?.provider })}><Link2 size={14} />Rapprocher</button> : '—'}</td>
                    <td className="r amount">{money(t.amount)}{Number(t.fees) > 0 && <small>frais {money(t.fees)}</small>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ImportTx open={importing} onClose={() => setImporting(false)} accounts={accounts} done={refresh} />
      <MatchTx tx={matching} orders={orders} onClose={() => setMatching(null)} done={refresh} />
    </div>
  );
}
