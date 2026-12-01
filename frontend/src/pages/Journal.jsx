import { useState } from 'react';
import { useLoad, userName, dateTime, Skeleton, Empty, ErrorNote, LABELS } from '../ui';
import { describe } from './Dashboard';

export default function Journal() {
  const [logs, , err] = useLoad('/audit-logs/');
  const [users] = useLoad('/users/');
  const [who, setWho] = useState('');
  const byId = Object.fromEntries((users || []).map((u) => [u.id, u]));
  const list = (logs || []).filter((l) => !who || String(l.user) === who);
  const extra = (l) => {
    const d = l.details || {};
    return [d.status && LABELS[d.status], d.amount && `${Number(d.amount).toLocaleString('fr-FR')} F`, d.reference, d.order && `commande #${d.order}`, d.reason && `« ${d.reason} »`, d.note && `« ${d.note} »`, d.kind && ({ cni: "Carte d'identité", permis: 'Permis', carte_grise: 'Carte grise', assurance: 'Assurance', photo: "Photo d'identité" }[d.kind] || d.kind)].filter(Boolean).join(' · ');
  };
  return (
    <div className="page">
      <div className="page-head"><div><h1>Journal</h1><p className="muted">Chaque action est enregistrée et ne peut pas être modifiée.</p></div></div>
      <div className="toolbar"><select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Utilisateur"><option value="">Tout le monde</option>{(users || []).map((u) => <option key={u.id} value={u.id}>{userName(u)}</option>)}</select></div>
      <ErrorNote>{err}</ErrorNote>
      {!logs ? <Skeleton /> : list.length === 0 ? <Empty title="Aucune action enregistrée" /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Quand</th><th>Qui</th><th>Action</th><th>Détails</th></tr></thead>
          <tbody>{list.map((l) => (
            <tr key={l.id} className="static"><td>{dateTime(l.created_at)}</td><td>{l.user ? userName(byId[l.user]) : 'Système'}</td>
              <td>{describe(l)} {l.object_type === 'Order' ? `#${l.object_id}` : l.object_type === 'User' ? userName(byId[l.object_id]) : ''}</td><td className="muted">{extra(l)}</td></tr>))}</tbody>
        </table></div>
      )}
    </div>
  );
}
