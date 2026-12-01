import { useEffect, useState } from 'react';
import { Plus, Phone, KeyRound } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, userName, Avatar, Badge, Drawer, Field, Empty, Skeleton, ErrorNote, Confirm } from '../ui';

function DriverForm({ user, open, onClose, done }) {
  const empty = { first_name: '', last_name: '', username: '', phone: '', password: '' };
  const [f, setF] = useState(empty);
  const [err, setErr] = useState('');
  const toast = useToast();
  useEffect(() => { if (open) { setF(user ? { ...empty, ...user, password: '' } : empty); setErr(''); } }, [open, user?.id]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    const body = { first_name: f.first_name, last_name: f.last_name, username: f.username, phone: f.phone, ...(f.password ? { password: f.password } : {}) };
    try {
      if (user) await api(`/users/${user.id}/`, { method: 'PATCH', body });
      else await api('/users/', { method: 'POST', body: { ...body, role: 'driver' } });
      toast(user ? 'Livreur mis à jour' : `Livreur créé. Il se connecte avec l'identifiant « ${f.username} ».`); done(); onClose();
    } catch (x) { setErr(x.message); }
  };
  return (
    <Drawer open={open} onClose={onClose} title={user ? 'Modifier le livreur' : 'Nouveau livreur'}
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" form="drv">{user ? 'Enregistrer' : 'Créer le livreur'}</button></>}>
      <form id="drv" className="form" onSubmit={submit}>
        <div className="two"><Field label="Prénom"><input required value={f.first_name} onChange={set('first_name')} /></Field>
          <Field label="Nom"><input value={f.last_name} onChange={set('last_name')} /></Field></div>
        <Field label="Téléphone"><input inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Identifiant de connexion"><input required autoCapitalize="none" value={f.username} onChange={set('username')} /></Field>
        <Field label={user ? 'Nouveau mot de passe' : 'Mot de passe'} hint={user ? 'Laissez vide pour ne pas le changer.' : 'Au moins 6 caractères. Communiquez-le au livreur en personne.'}>
          <input type="text" minLength={6} required={!user} value={f.password} onChange={set('password')} /></Field>
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

export default function Team() {
  const [users, reload, err] = useLoad('/users/');
  const [orders] = useLoad('/orders/');
  const [editing, setEditing] = useState(undefined);
  const [toggling, setToggling] = useState(null);
  const toast = useToast();
  const drivers = (users || []).filter((u) => u.role === 'driver').sort((a, b) => b.is_active - a.is_active);
  const stats = (u) => {
    const mine = (orders || []).filter((o) => o.driver === u.id);
    return { live: mine.filter((o) => ['assigned', 'picked_up', 'on_the_way'].includes(o.delivery_status)).length, done: mine.filter((o) => o.delivery_status === 'delivered').length, failed: mine.filter((o) => o.delivery_status === 'failed').length };
  };
  const toggle = async () => {
    const u = toggling; setToggling(null);
    await api(`/users/${u.id}/`, { method: 'PATCH', body: { is_active: !u.is_active } });
    toast(u.is_active ? `${userName(u)} ne peut plus se connecter` : `${userName(u)} est réactivé`); reload();
  };
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Livreurs</h1><p className="muted">{drivers.filter((u) => u.is_active).length} actif(s)</p></div>
        <button className="btn primary" onClick={() => setEditing(null)}><Plus size={18} />Nouveau livreur</button>
      </div>
      <ErrorNote>{err}</ErrorNote>
      {!users ? <Skeleton /> : drivers.length === 0 ? <Empty title="Aucun livreur" text="Ajoutez vos livreurs pour leur attribuer des commandes." action={<button className="btn primary" onClick={() => setEditing(null)}>Nouveau livreur</button>} /> : (
        <ul className="people">
          {drivers.map((u) => { const s = stats(u); return (
            <li key={u.id} className={u.is_active ? '' : 'off'}>
              <Avatar u={u} size={44} />
              <div className="people-main"><b>{userName(u)}</b>
                <small>{u.phone ? <a href={'tel:' + u.phone}><Phone size={12} /> {u.phone}</a> : 'Pas de téléphone'} · {u.username}</small></div>
              <div className="people-stats"><span><b>{s.live}</b> en cours</span><span><b>{s.done}</b> livrées</span>{s.failed > 0 && <span className="bad"><b>{s.failed}</b> échecs</span>}</div>
              {!u.is_active && <Badge s="failed">Désactivé</Badge>}
              <div className="people-actions">
                <button className="btn ghost small" onClick={() => setEditing(u)}><KeyRound size={14} />Modifier</button>
                <button className={'btn small ' + (u.is_active ? 'ghost danger-text' : 'ghost')} onClick={() => setToggling(u)}>{u.is_active ? 'Désactiver' : 'Réactiver'}</button>
              </div>
            </li>); })}
        </ul>
      )}
      <DriverForm open={editing !== undefined} user={editing} onClose={() => setEditing(undefined)} done={reload} />
      <Confirm open={!!toggling} danger={toggling?.is_active} title={toggling?.is_active ? `Désactiver ${userName(toggling)} ?` : `Réactiver ${userName(toggling)} ?`}
        text={toggling?.is_active ? 'Il ne pourra plus se connecter. Ses livraisons passées restent dans l\'historique.' : 'Il pourra de nouveau se connecter et recevoir des missions.'}
        confirm={toggling?.is_active ? 'Désactiver' : 'Réactiver'} onCancel={() => setToggling(null)} onConfirm={toggle} />
    </div>
  );
}
