import { useEffect, useState } from 'react';
import { Wallet, Settings2 } from 'lucide-react';
import { api } from '../api';
import { useLoad, money, dateTime, Skeleton, ErrorNote, PageHead, Drawer, Field, Empty, useToast } from '../ui';

const METHODS = [['wave', 'Wave'], ['orange_money', 'Orange Money'], ['especes', 'Espèces'], ['autre', 'Autre']];
const METHOD_LABEL = Object.fromEntries(METHODS);
export const ruleText = (rule) => (!rule ? '' : rule.mode === 'fixed'
  ? `${money(rule.value)} par course livrée`
  : `${rule.value} % du tarif de livraison`);

function RuleDrawer({ rule, open, onClose, done }) {
  const [form, setForm] = useState({ mode: 'percent', value: 0 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  useEffect(() => { if (open && rule) { setForm({ mode: rule.mode, value: rule.value }); setErr(''); } }, [open, rule]);
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await api('/pay-settings/', { method: 'PUT', body: { mode: form.mode, value: Number(form.value) } });
      toast(r.recomputed ? `Règle enregistrée · ${r.recomputed} gain(s) non payé(s) recalculé(s)` : 'Règle enregistrée');
      done(); onClose();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <Drawer open={open} onClose={onClose} title="Rémunération des livreurs"
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" form="rule" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></>}>
      <form id="rule" className="form" onSubmit={save}>
        <div className="seg">{[['percent', 'Pourcentage'], ['fixed', 'Montant fixe']].map(([v, l]) => <button type="button" key={v} className={form.mode === v ? 'on' : ''} onClick={() => setForm({ ...form, mode: v })}>{l}</button>)}</div>
        <Field label={form.mode === 'fixed' ? 'Montant par course livrée (FCFA)' : 'Part du tarif de livraison pour le livreur (%)'}
          hint={form.mode === 'fixed' ? 'Exemple : 1 000 F par colis livré, quelle que soit la zone.' : 'Exemple : 70 % d’une livraison à 2 000 F = 1 400 F pour le livreur.'}>
          <input type="number" min="0" max={form.mode === 'percent' ? 100 : undefined} required value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
        </Field>
        <p className="notice">Le changement s’applique aussi aux courses livrées <b>pas encore versées</b>. Les gains déjà versés ne changent jamais.</p>
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

function PayDrawer({ row, onClose, done }) {
  const [form, setForm] = useState({ method: 'wave', note: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [detail] = useLoad(row ? `/earnings/drivers/${row.driver}/` : null);
  const toast = useToast();
  if (!row) return null;
  const pay = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      await api('/earnings/payouts/', { method: 'POST', body: { driver: row.driver, ...form } });
      toast(`Versement de ${money(row.unpaid_total)} enregistré pour ${row.driver_name}`);
      done(); onClose();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <Drawer open onClose={onClose} title={row.driver_name} wide
      footer={<><button className="btn ghost" onClick={onClose}>Fermer</button>{row.unpaid_total > 0 && <button className="btn primary" form="payout" disabled={busy}>{busy ? 'Enregistrement…' : `J’ai versé ${money(row.unpaid_total)}`}</button>}</>}>
      {row.unpaid_total > 0 ? <form id="payout" className="form" onSubmit={pay}>
        <p className="muted">À verser : <b>{money(row.unpaid_total)}</b> pour {row.unpaid_count} course(s). Enregistrez le versement <b>après</b> avoir envoyé l’argent au livreur.</p>
        <Field label="Moyen utilisé"><select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Note (facultatif)" hint="Ex. référence de la transaction Wave."><input maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
        <ErrorNote>{err}</ErrorNote>
      </form> : <p className="muted">Rien à verser pour le moment.</p>}
      <h3>Dernières courses</h3>
      {!detail ? <Skeleton rows={3} /> : detail.earnings.length === 0 ? <p className="muted">Aucune course livrée.</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Commande</th><th>Date</th><th>Zone</th><th>Gain</th><th>État</th></tr></thead>
          <tbody>{detail.earnings.map((e) => <tr key={e.id}><td>#{e.order}</td><td>{dateTime(e.created_at)}</td><td>{e.zone || '—'}</td><td className="amount">{money(e.amount)}</td><td>{e.paid ? 'Versé' : 'À verser'}</td></tr>)}</tbody>
        </table></div>
      )}
      {detail?.payouts?.length > 0 && <><h3>Versements</h3><ul className="feed">{detail.payouts.map((p) => <li key={p.id}><b>{money(p.amount)}</b> · {METHOD_LABEL[p.method] || p.method || '—'} · {p.count} course(s){p.note && ` · ${p.note}`}<time>{dateTime(p.paid_at)}</time></li>)}</ul></>}
    </Drawer>
  );
}

export default function Earnings() {
  const [d, reload, err] = useLoad('/earnings/');
  const [ruleOpen, setRuleOpen] = useState(false);
  const [paying, setPaying] = useState(null);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!d) return <Skeleton rows={6} />;
  const due = d.drivers.reduce((s, r) => s + Number(r.unpaid_total), 0);
  const unset = Number(d.rule.value) === 0;
  return (
    <div className="page">
      <PageHead tag="Gains des livreurs" title="À verser :" accent={money(due)}>
        <button className="btn ghost" onClick={() => setRuleOpen(true)}><Settings2 size={18} />Règle de rémunération</button>
      </PageHead>
      {unset ? <p className="notice check">Aucune rémunération n’est réglée : les gains sont à 0 F. Cliquez sur « Règle de rémunération » pour choisir un pourcentage ou un montant par course.</p>
        : <p className="muted">Règle actuelle : <b>{ruleText(d.rule)}</b>.</p>}
      {d.drivers.length === 0 ? <Empty icon={Wallet} title="Aucun livreur" text="Les livreurs validés apparaîtront ici avec leur solde." /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Livreur</th><th>À verser</th><th>Courses</th><th>Déjà versé</th><th>Dernier versement</th><th /></tr></thead>
          <tbody>{d.drivers.map((r) => (
            <tr key={r.driver} className="clickable" onClick={() => setPaying(r)}>
              <td><b>{r.driver_name}</b>{r.driver_phone && <small className="muted"> · {r.driver_phone}</small>}</td>
              <td className="amount"><b>{money(r.unpaid_total)}</b></td>
              <td>{r.unpaid_count}</td>
              <td className="amount">{money(r.paid_total)}</td>
              <td>{r.last_payout_at ? dateTime(r.last_payout_at) : '—'}</td>
              <td><button className="btn small ghost" onClick={(e) => { e.stopPropagation(); setPaying(r); }}>{Number(r.unpaid_total) > 0 ? 'Verser' : 'Détail'}</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <RuleDrawer rule={d.rule} open={ruleOpen} onClose={() => setRuleOpen(false)} done={reload} />
      <PayDrawer row={paying} onClose={() => setPaying(null)} done={reload} />
    </div>
  );
}
