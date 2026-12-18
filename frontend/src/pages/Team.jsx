import { StarsView } from '../Stars';
import { useEffect, useState } from 'react';
import { Plus, Phone, Camera, FileCheck2, Bike, MapPin } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, userName, Avatar, Badge, Drawer, Field, Empty, Skeleton, ErrorNote, Confirm , PageHead } from '../ui';

/* Pièces du dossier livreur. required : exigée à l'inscription. num / exp : champs affichés. */
export const DOCS = [
  { kind: 'photo', label: "Photo d'identité", required: true },
  { kind: 'cni', label: "Carte d'identité (CNI)", required: true, num: 'Numéro de la CNI', exp: true, back: true },
  { kind: 'permis', label: 'Permis de conduire', required: false, num: 'Numéro du permis', exp: true, back: true },
  { kind: 'carte_grise', label: 'Carte grise du véhicule', required: true, num: 'Numéro de la carte grise', back: true },
  { kind: 'assurance', label: 'Assurance du véhicule', required: true, num: 'Numéro de police', exp: true, back: true },
];
const today = () => new Date().toISOString().slice(0, 10);
export const expired = (u) => (u.documents || []).filter((d) => d.expires_on && d.expires_on < today());

/* État du dossier, pour la liste et l'accueil */
export function fileStatus(u) {
  const exp = expired(u);
  if (exp.length) return ['bad', `${exp.length} pièce(s) expirée(s)`];
  if (u.missing_documents?.length) return ['check', `${u.missing_documents.length} pièce(s) manquante(s)`];
  return ['ok', 'Dossier complet'];
}

function DocSlot({ d, existing, value, onChange, showError }) {
  const preview = value.file ? URL.createObjectURL(value.file) : existing?.file;
  const backPreview = value.back_file ? URL.createObjectURL(value.back_file) : existing?.back_file;
  const hasNumber = !d.num || Boolean(String(value.number || '').trim());
  const hasValidExpiry = !d.exp || Boolean(value.expires_on && value.expires_on >= today());
  const optionalStarted = !d.required && Boolean(value.file || value.back_file || String(value.number || '').trim() || value.expires_on);
  const required = d.required || optionalStarted;
  const incomplete = required && (!preview || !hasNumber || !hasValidExpiry);
  const isExpired = value.expires_on && value.expires_on < today();
  return (
    <div className={'doc-slot' + (showError && incomplete ? ' missing' : '')}>
      <label className="doc-thumb" aria-label={(preview ? 'Remplacer : ' : 'Ajouter : ') + d.label}>
        {preview ? <img src={preview} alt={d.label} /> : <Camera size={22} strokeWidth={1.5} />}
        <input type="file" accept="image/*" capture={d.kind === 'photo' ? 'user' : 'environment'} onChange={(e) => e.target.files[0] && onChange({ ...value, file: e.target.files[0] })} />
      </label>
      <div className="doc-fields">
        <div className="doc-title"><b>{d.label}</b>
          {preview ? <Badge s="confirmed">{value.file ? (existing ? 'Sera remplacée' : 'Ajoutée') : 'Enregistrée'}</Badge> : <span className={required ? 'req' : 'opt'}>{required ? 'Obligatoire' : 'Facultative'}</span>}
          {isExpired && <Badge s="failed">Expirée</Badge>}
          {existing && !value.file && <a className="doc-view" href={existing.file} target="_blank" rel="noreferrer">Voir en grand</a>}
        </div>
        {d.back && <div className="doc-back">
          <label className="doc-thumb" aria-label="Ajouter ou remplacer le verso">
            {backPreview ? <img src={backPreview} alt={`Verso · ${d.label}`} /> : <span>Verso</span>}
            <input type="file" accept="image/*" capture="environment" onChange={(e) => e.target.files[0] && onChange({ ...value, back_file: e.target.files[0] })} />
          </label>
          {backPreview && <a className="doc-view" href={backPreview} target="_blank" rel="noreferrer">Voir le verso</a>}
        </div>}
        {(d.num || d.exp) && (
          <div className="doc-inputs">
            {d.num && <input required={required} aria-label={d.num} placeholder={d.num + (required ? ' *' : '')} value={value.number} onChange={(e) => onChange({ ...value, number: e.target.value })} />}
            {d.exp && <label className="date"><span>Date d’expiration{required ? ' *' : ''}</span><input required={required} min={today()} type="date" value={value.expires_on} onChange={(e) => onChange({ ...value, expires_on: e.target.value })} /></label>}
          </div>
        )}
        {!preview && <small className="muted">Touchez le cadre pour prendre la pièce en photo, bien à plat et lisible.</small>}
      </div>
    </div>
  );
}

function DriverForm({ user, open, onClose, done }) {
  const empty = { first_name: '', last_name: '', username: '', phone: '', matricule: '', zone: '', password: '' };
  const [f, setF] = useState(empty);
  const [docs, setDocs] = useState({});
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState('');
  const [createdId, setCreatedId] = useState(null); // si l'envoi d'une pièce échoue après la création
  const toast = useToast();
  const byKind = Object.fromEntries((user?.documents || []).map((d) => [d.kind, d]));

  useEffect(() => {
    if (!open) return;
    setF(user ? { ...empty, ...user, password: '' } : empty);
    setDocs(Object.fromEntries(DOCS.map((d) => [d.kind, { file: null, back_file: null, number: byKind[d.kind]?.number || '', expires_on: byKind[d.kind]?.expires_on || '' }])));
    setErr(''); setTried(false); setCreatedId(null);
  }, [open, user?.id]);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const missing = DOCS.filter((d) => {
    const value = docs[d.kind] || {};
    const saved = byKind[d.kind];
    const optionalStarted = !d.required && Boolean(saved || value.file || value.back_file || String(value.number || '').trim() || value.expires_on);
    if (!d.required && !optionalStarted) return false;
    const hasFile = Boolean(saved || value.file || value.sent);
    const hasNumber = !d.num || Boolean(String(value.number || '').trim());
    const hasValidExpiry = !d.exp || Boolean(value.expires_on && value.expires_on >= today());
    return !hasFile || !hasNumber || !hasValidExpiry;
  });
  const requiredCount = DOCS.filter((d) => d.required).length;

  const submit = async (e) => {
    e.preventDefault(); setTried(true); setErr('');
    if (!user && missing.length) { setErr(`Il manque : ${missing.map((d) => d.label).join(', ')}.`); return; }
    setBusy(true);
    try {
      const body = { first_name: f.first_name, last_name: f.last_name, username: f.username, phone: f.phone, matricule: f.matricule, zone: f.zone, ...(f.password ? { password: f.password } : {}) };
      const id = user?.id || createdId;
      const u = id ? await api(`/users/${id}/`, { method: 'PATCH', body }) : await api('/users/', { method: 'POST', body: { ...body, role: 'driver' } });
      if (!user) setCreatedId(u.id);
      for (const d of DOCS) {
        const v = docs[d.kind]; const old = byKind[d.kind];
        if ((v.file || v.back_file) && old) {
          const fd = new FormData();
          if (v.file) fd.append('file', v.file);
          if (v.back_file) fd.append('back_file', v.back_file);
          fd.append('number', v.number || '');
          if (v.expires_on) fd.append('expires_on', v.expires_on);
          await api(`/driver-documents/${old.id}/`, { method: 'PATCH', body: fd });
          setDocs((x) => ({ ...x, [d.kind]: { ...x[d.kind], file: null, back_file: null, sent: true } }));
        } else if (v.file && !v.sent) {
          const fd = new FormData();
          fd.append('driver', u.id); fd.append('kind', d.kind); fd.append('number', v.number || '');
          if (v.expires_on) fd.append('expires_on', v.expires_on);
          fd.append('file', v.file);
          if (v.back_file) fd.append('back_file', v.back_file);
          await api('/driver-documents/', { method: 'POST', body: fd });
          setDocs((x) => ({ ...x, [d.kind]: { ...x[d.kind], file: null, back_file: null, sent: true } }));
        } else if (old && (v.number !== old.number || (v.expires_on || null) !== old.expires_on)) {
          await api(`/driver-documents/${old.id}/`, { method: 'PATCH', body: { number: v.number, expires_on: v.expires_on || null } });
        }
      }
      toast(user ? 'Dossier du livreur mis à jour' : `Livreur inscrit. Il se connecte avec l'identifiant « ${f.username} ».`);
      done(); onClose();
    } catch (x) { setErr(x.message); done(); } finally { setBusy(false); }
  };

  return (
    <Drawer open={open} onClose={onClose} wide title={user ? `Dossier de ${userName(user)}` : 'Inscrire un livreur'}
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" form="drv" disabled={busy}>{busy ? 'Enregistrement…' : user ? 'Enregistrer' : 'Inscrire le livreur'}</button></>}>
      <form id="drv" className="form" onSubmit={submit} noValidate={false}>
        <fieldset><legend>Identité</legend>
          <div className="two"><Field label="Prénom"><input required value={f.first_name} onChange={set('first_name')} /></Field>
            <Field label="Nom"><input required value={f.last_name} onChange={set('last_name')} /></Field></div>
          <div className="two"><Field label="Téléphone"><input required inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="77 123 45 67" /></Field>
            <Field label="Numéro de matricule" hint="Plaque d'immatriculation du véhicule."><input required className="plate" value={f.matricule} onChange={set('matricule')} placeholder="DK-1234-AB" /></Field></div>
          <Field label="Zone habituelle de livraison" hint="Quartier ou secteur, par exemple Plateau, Médina ou Parcelles Assainies."><input required value={f.zone} onChange={set('zone')} placeholder="Ex. Médina" /></Field>
        </fieldset>

        <fieldset><legend>Pièces du dossier <span className="progress">{requiredCount - missing.filter((d) => d.required).length}/{requiredCount} obligatoires</span></legend>
          <p className="muted docs-guidance">Les pièces marquées d’un astérisque sont requises. Le verso est facultatif; le permis reste facultatif.</p>
          <div className="docs">
            {DOCS.map((d) => docs[d.kind] && <DocSlot key={d.kind} d={d} existing={byKind[d.kind]} value={docs[d.kind]} showError={tried} onChange={(v) => { setDocs({ ...docs, [d.kind]: v }); setErr(''); }} />)}
          </div>
        </fieldset>

        <fieldset><legend>Connexion à l'application</legend>
          <div className="two"><Field label="Identifiant"><input required autoCapitalize="none" value={f.username} onChange={set('username')} /></Field>
            <Field label={user ? 'Nouveau mot de passe' : 'Mot de passe'} hint={user ? 'Laissez vide pour le garder.' : 'Au moins 6 caractères, à remettre en personne.'}>
              <input type="text" minLength={6} required={!user} value={f.password} onChange={set('password')} /></Field></div>
        </fieldset>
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
  const pendingAdmins = (users || []).filter((u) => u.role === 'admin' && !u.is_active);
  const open = editing && users?.find((u) => u.id === editing.id);
  const stats = (u) => {
    const mine = (orders || []).filter((o) => o.driver === u.id);
    return { live: mine.filter((o) => ['assigned', 'picked_up', 'on_the_way'].includes(o.delivery_status)).length, done: mine.filter((o) => o.delivery_status === 'delivered').length };
  };
  const toggle = async () => {
    const u = toggling; setToggling(null);
    await api(`/users/${u.id}/`, { method: 'PATCH', body: { is_active: !u.is_active } });
    toast(u.is_active ? `${userName(u)} ne peut plus se connecter` : `${userName(u)} est réactivé`); reload();
  };
  const incomplete = drivers.filter((u) => u.is_active && fileStatus(u)[0] !== 'ok').length;
  return (
    <div className="page">
      <PageHead tag="Livreurs" title={`${drivers.filter((u) => u.is_active).length} livreur(s) actif(s),`} accent={incomplete ? `${incomplete} dossier(s) à compléter` : 'dossiers complets'}>
        <button className="btn primary" onClick={() => setEditing(null)}><Plus size={18} />Inscrire un livreur</button>
      </PageHead>
      {pendingAdmins.length > 0 && <section className="panel pending-accounts"><div><span className="section-kicker">Validation requise</span><h2>Demandes de compte administrateur</h2><p className="muted">Vérifiez chaque demande avant d’activer l’accès aux données de gestion.</p></div>
        {pendingAdmins.map((u) => <div className="pending-account" key={u.id}><Avatar u={u} /><span><b>{userName(u)}</b><small>{u.username} · {u.phone || 'Sans téléphone'}</small></span><button className="btn primary small" onClick={() => setToggling(u)}>Valider le compte</button></div>)}
      </section>}
      <ErrorNote>{err}</ErrorNote>
      {!users ? <Skeleton /> : drivers.length === 0 ? <Empty title="Aucun livreur" text="Inscrivez vos livreurs avec leurs pièces pour leur attribuer des commandes." action={<button className="btn primary" onClick={() => setEditing(null)}>Inscrire un livreur</button>} /> : (
        <ul className="people">
          {drivers.map((u) => { const s = stats(u); const [tone, label] = fileStatus(u); const photo = u.documents?.find((d) => d.kind === 'photo'); return (
            <li key={u.id} className={u.is_active ? '' : 'off'}>
              {photo ? <img className="avatar photo" src={photo.file} alt="" width="44" height="44" /> : <Avatar u={u} size={44} />}
              <div className="people-main"><b>{userName(u)}</b>
                <small className="driver-zone"><MapPin size={12} />{u.zone || 'Zone non renseignée'}</small>
                <small>{u.phone ? <a href={'tel:' + u.phone}><Phone size={12} /> {u.phone}</a> : 'Pas de téléphone'}{u.matricule && <> · <span className="plate-chip"><Bike size={12} />{u.matricule}</span></>}</small></div>
              <div className="people-stats"><span><b>{s.live}</b> en cours</span><span><b>{s.done}</b> livrées</span>{u.role === 'driver' && <span><StarsView value={u.rating_average} count={u.rating_count || null} /></span>}</div>
              <Badge s={{ ok: 'confirmed', check: 'to_check', bad: 'failed' }[tone]}>{label}</Badge>
              {!u.is_active && <Badge s="failed">Désactivé</Badge>}
              <div className="people-actions">
                <button className="btn ghost small" onClick={() => setEditing(u)}><FileCheck2 size={14} />Dossier</button>
                <button className={'btn small ghost' + (u.is_active ? ' danger-text' : '')} onClick={() => setToggling(u)}>{u.is_active ? 'Désactiver' : 'Réactiver'}</button>
              </div>
            </li>); })}
        </ul>
      )}
      <DriverForm open={editing !== undefined} user={open || null} onClose={() => setEditing(undefined)} done={reload} />
      <Confirm open={!!toggling} danger={toggling?.is_active} title={toggling?.is_active ? `Désactiver ${userName(toggling)} ?` : `Valider le compte de ${userName(toggling)} ?`}
        text={toggling?.is_active ? "Il ne pourra plus se connecter. Ses livraisons passées et son dossier restent conservés." : 'Ce compte aura accès à l’espace administrateur et à ses données.'}
        confirm={toggling?.is_active ? 'Désactiver' : 'Valider le compte'} onCancel={() => setToggling(null)} onConfirm={toggle} />
    </div>
  );
}
