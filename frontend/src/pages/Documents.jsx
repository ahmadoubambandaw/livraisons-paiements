import { useEffect, useState } from 'react';
import { FileDown, Building2 } from 'lucide-react';
import { api, downloadFile } from '../api';
import { useLoad, money, Skeleton, ErrorNote, PageHead, Field, Empty, useToast } from '../ui';

const thisMonth = () => new Date().toISOString().slice(0, 7);

function CompanyForm() {
  const [data, reload, err] = useLoad('/company/');
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  useEffect(() => { if (data) setF(data); }, [data]);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!f) return <Skeleton rows={3} />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/company/', { method: 'PUT', body: f }); toast('Coordonnées enregistrées'); reload(); }
    catch (x) { setError(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="form company-form" onSubmit={save}>
      <div className="two">
        <Field label="Nom de l’entreprise"><input required maxLength={150} value={f.name} onChange={set('name')} /></Field>
        <Field label="Téléphone"><input maxLength={60} value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Adresse"><input maxLength={300} value={f.address} onChange={set('address')} placeholder="Quartier, ville" /></Field>
        <Field label="E-mail"><input maxLength={150} value={f.email} onChange={set('email')} /></Field>
        <Field label="NINEA"><input maxLength={60} value={f.ninea} onChange={set('ninea')} /></Field>
        <Field label="RCCM"><input maxLength={60} value={f.rccm} onChange={set('rccm')} /></Field>
      </div>
      <Field label="Mention légale (facultatif)" hint="Ex. « TVA non applicable » ou votre régime fiscal. Imprimée en bas des reçus et relevés.">
        <input maxLength={300} value={f.legal_mention} onChange={set('legal_mention')} /></Field>
      <ErrorNote>{error}</ErrorNote>
      <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
    </form>
  );
}

export default function Documents() {
  const [month, setMonth] = useState(thisMonth());
  const [d, reload, err] = useLoad(`/statements/?month=${month}`);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const toast = useToast();
  const download = async (s) => {
    setBusy(s.sender_phone); setError('');
    try { await downloadFile(`/statements/pdf/?month=${month}&phone=${s.sender_phone}`, 'releve.pdf'); toast('Relevé téléchargé'); reload(); }
    catch (x) { setError(x.message); } finally { setBusy(''); }
  };
  const total = (d?.senders || []).reduce((sum, s) => sum + s.total, 0);
  return (
    <div className="page">
      <PageHead tag="Reçus et relevés" title="Relevés mensuels," accent={d ? `${money(total)} livrés` : 'par expéditeur'}>
        <label className="month-pick">Mois <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
      </PageHead>
      <p className="muted">Un relevé par boutique ou expéditeur (regroupés par numéro de téléphone), avec toutes ses livraisons du mois, ce qui est payé et ce qui reste à payer. Le numéro du relevé est attribué une fois et ne change plus. Les reçus de paiement se téléchargent depuis chaque commande payée.</p>
      <ErrorNote>{err || error}</ErrorNote>
      {!d ? <Skeleton rows={4} /> : d.senders.length === 0 ? <Empty icon={FileDown} title="Aucune livraison ce mois-ci" text="Les expéditeurs apparaissent ici dès qu’un de leurs colis est livré." /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Expéditeur</th><th>Livraisons</th><th>Total</th><th>Payé</th><th>Reste</th><th>N° relevé</th><th /></tr></thead>
          <tbody>{d.senders.map((s) => (
            <tr key={s.sender_phone}>
              <td><b>{s.sender_name}</b><small className="muted"> · {s.sender_phone}</small></td>
              <td>{s.count}</td>
              <td className="amount">{money(s.total)}</td>
              <td className="amount">{money(s.paid)}</td>
              <td className="amount"><b>{money(s.total - s.paid)}</b></td>
              <td>{s.number || '—'}</td>
              <td><button className="btn small ghost" disabled={busy === s.sender_phone} onClick={() => download(s)}><FileDown size={16} />{busy === s.sender_phone ? '…' : 'PDF'}</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <section className="panel">
        <h2><Building2 size={18} /> Coordonnées sur les documents</h2>
        <p className="muted">Ces informations apparaissent en haut de chaque reçu et relevé, à côté de votre logo.</p>
        <CompanyForm />
      </section>
    </div>
  );
}
