import { useRef, useState } from 'react';
import { ArrowLeft, Bike, BriefcaseBusiness, Camera, ShieldCheck, Truck } from 'lucide-react';
import { api } from '../api';
import { ErrorNote, Field } from '../ui';

const DRIVER_DOCS = [
  { kind: 'photo', label: "🤳 Photo d'identité" },
  { kind: 'cni', back: 'cni_back', label: '🪪 Carte nationale d’identité', number: 'Numéro CNI', expiry: true },
  { kind: 'permis', back: 'permis_back', label: '🪪 Permis de conduire', number: 'Numéro du permis', expiry: true, required: false },
  { kind: 'carte_grise', back: 'carte_grise_back', label: '🚗 Carte grise du véhicule', number: 'Numéro de carte grise' },
  { kind: 'assurance', back: 'assurance_back', label: '📃 Assurance du véhicule', number: 'Numéro de police', expiry: true },
];
const dateMin = () => new Date().toISOString().slice(0, 10);

export default function Register({ onBack }) {
  const [role, setRole] = useState('driver');
  const [form, setForm] = useState({ first_name: '', last_name: '', phone: '', username: '', password: '', matricule: '', zone: '' });
  const [files, setFiles] = useState({});
  const [meta, setMeta] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [reading, setReading] = useState({}); // état de la lecture automatique, par pièce
  const readRequest = useRef({});

  /* Lit la photo de la pièce et pré-remplit numéro, date d'expiration, nom, immatriculation.
     Les champs restent modifiables : le livreur vérifie avant d'envoyer. */
  const readDocument = async (doc, front, back) => {
    if (!doc.number || !front) return;
    const requestId = (readRequest.current[doc.kind] || 0) + 1;
    readRequest.current[doc.kind] = requestId;
    setReading((value) => ({ ...value, [doc.kind]: { status: 'busy' } }));
    try {
      const body = new FormData();
      body.append('kind', doc.kind);
      body.append('file', front);
      if (back) body.append('back_file', back);
      const data = await api('/auth/read-document/', { method: 'POST', body });
      if (readRequest.current[doc.kind] !== requestId) return;
      if (!data.readable) {
        setReading((value) => ({ ...value, [doc.kind]: { status: 'fail', text: 'Pièce illisible : reprenez une photo nette, bien éclairée, ou saisissez les informations.' } }));
        return;
      }
      setMeta((value) => {
        const next = { ...value };
        if (data.number) next[`${doc.kind}_number`] = data.number;
        if (doc.expiry && data.expires_on) next[`${doc.kind}_expires_on`] = data.expires_on;
        return next;
      });
      setForm((value) => ({
        ...value,
        first_name: value.first_name || data.first_name || '',
        last_name: value.last_name || data.last_name || '',
        matricule: value.matricule || data.matricule || '',
      }));
      const expired = doc.expiry && data.expires_on && data.expires_on < dateMin();
      setReading((value) => ({ ...value, [doc.kind]: expired
        ? { status: 'fail', text: 'Cette pièce semble expirée : vérifiez la date ou fournissez une pièce valide.' }
        : { status: 'ok', text: data.number || data.expires_on ? 'Informations lues automatiquement : vérifiez-les.' : 'Peu d’informations lisibles : complétez à la main.' } }));
    } catch (x) {
      if (readRequest.current[doc.kind] !== requestId) return;
      setReading((value) => ({ ...value, [doc.kind]: { status: 'fail', text: 'Lecture automatique indisponible : saisissez les informations.' } }));
    }
  };
  const update = (key) => (e) => setForm((value) => ({ ...value, [key]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const body = new FormData();
      body.append('role', role);
      Object.entries(form).forEach(([key, value]) => { if (value) body.append(key, value); });
      if (role === 'driver') DRIVER_DOCS.forEach((doc) => {
        if (files[doc.kind]) body.append(doc.kind, files[doc.kind]);
        if (doc.back && files[doc.back]) body.append(doc.back, files[doc.back]);
        if (doc.number) body.append(`${doc.kind}_number`, meta[`${doc.kind}_number`] || '');
        if (doc.expiry) body.append(`${doc.kind}_expires_on`, meta[`${doc.kind}_expires_on`] || '');
      });
      await api('/auth/register/', { method: 'POST', body });
      setSubmitted(true);
    } catch (x) { setError(x.message || 'Impossible d’envoyer la demande. Vérifiez les informations.'); }
    finally { setBusy(false); }
  };

  return (
    <main className="register-page">
      <header className="tracking-header"><a className="brand tracking-brand" href="#" onClick={(e) => { e.preventDefault(); onBack(); }}><span className="brand-mark"><Truck size={22} /></span><span>Nio Far <b>Logistic</b></span></a><button className="tracking-back" onClick={onBack}><ArrowLeft size={16} />Connexion</button></header>
      <section className="register-card">
        {submitted ? <div className="register-success"><span><ShieldCheck size={28} /></span><p className="login-eyebrow">DEMANDE REÇUE</p><h1>Merci, votre demande est envoyée.</h1><p>Votre compte sera activé après vérification par l’administration. Vous pourrez vous connecter avec l’identifiant choisi dès validation.</p><button className="btn primary" onClick={onBack}><ArrowLeft size={17} />Retour à la connexion</button></div> : <>
          <div className="register-heading"><span className="login-eyebrow">ESPACE PROFESSIONNEL</span><h1>Créer un compte</h1><p>Choisissez votre profil. Toute demande doit être validée par l’administration avant l’accès.</p></div>
          <div className="login-role-switch" role="group" aria-label="Type de compte">
            <button type="button" className={role === 'admin' ? 'active' : ''} aria-pressed={role === 'admin'} onClick={() => setRole('admin')}><BriefcaseBusiness size={17} />Administration</button>
            <button type="button" className={role === 'driver' ? 'active' : ''} aria-pressed={role === 'driver'} onClick={() => setRole('driver')}><Bike size={18} />Livreur</button>
          </div>
          <form className="register-form" onSubmit={submit}>
            <fieldset><legend>Informations personnelles</legend>
              <div className="two"><Field label="Prénom"><input required autoComplete="given-name" value={form.first_name} onChange={update('first_name')} /></Field><Field label="Nom"><input required autoComplete="family-name" value={form.last_name} onChange={update('last_name')} /></Field></div>
              <div className="two"><Field label="Téléphone"><input required type="tel" inputMode="tel" autoComplete="tel" placeholder="77 123 45 67" value={form.phone} onChange={update('phone')} /><span className="hint">Utilisé pour vous contacter au sujet de la validation.</span></Field><Field label="Identifiant"><input required autoCapitalize="none" autoComplete="username" value={form.username} onChange={update('username')} /></Field></div>
              <Field label="Mot de passe" hint="10 caractères minimum."><input required type="password" minLength={10} autoComplete="new-password" value={form.password} onChange={update('password')} /></Field>
            </fieldset>
            {role === 'driver' && <>
              <fieldset><legend>Zone et véhicule</legend>
                <div className="two"><Field label="Zone habituelle"><input required placeholder="Ex. Médina" value={form.zone} onChange={update('zone')} /></Field><Field label="Immatriculation"><input required placeholder="DK-1234-AB" value={form.matricule} onChange={update('matricule')} /></Field></div>
              </fieldset>
              <fieldset><legend>Pièces du dossier</legend><p className="muted register-doc-hint">Les pièces marquées * sont obligatoires. Le permis est facultatif; si vous le fournissez, complétez aussi son numéro et sa date de validité.</p>
                <div className="register-docs">{DRIVER_DOCS.map((doc) => {
                    const hasPermitDetails = doc.kind === 'permis' && Boolean(
                      files.permis || files.permis_back || meta.permis_number || meta.permis_expires_on,
                    );
                    const required = doc.required !== false || hasPermitDetails;
                    return <div key={doc.kind} className={'register-doc' + (files[doc.kind] ? ' has-file' : '')}>
                      <label className="register-file"><Camera size={18} /><span>{doc.label}{required ? ' *' : ' (facultatif)'}</span><small>{files[doc.kind]?.name || 'Ajouter une photo lisible'}</small><input required={required} type="file" accept="image/*" capture={doc.kind === 'photo' ? 'user' : 'environment'} onChange={(e) => { const file = e.target.files?.[0]; setFiles({ ...files, [doc.kind]: file }); readDocument(doc, file, doc.back && files[doc.back]); }} /></label>
                      {doc.back && <label className="register-file"><Camera size={18} /><span>Verso (facultatif)</span><small>{files[doc.back]?.name || 'Ajouter le verso'}</small><input type="file" accept="image/*" capture="environment" onChange={(e) => { const file = e.target.files?.[0]; setFiles({ ...files, [doc.back]: file }); if (files[doc.kind]) readDocument(doc, files[doc.kind], file); }} /></label>}
                      {reading[doc.kind] && <p className={'doc-reading ' + reading[doc.kind].status} role="status">
                        {reading[doc.kind].status === 'busy' ? 'Lecture de la pièce…' : reading[doc.kind].text}</p>}
                      {doc.number && <Field label={doc.number}><input required={required} value={meta[`${doc.kind}_number`] || ''} onChange={(e) => setMeta({ ...meta, [`${doc.kind}_number`]: e.target.value })} /></Field>}
                      {doc.expiry && <Field label="Date d’expiration"><input required={required} type="date" min={dateMin()} value={meta[`${doc.kind}_expires_on`] || ''} onChange={(e) => setMeta({ ...meta, [`${doc.kind}_expires_on`]: e.target.value })} /></Field>}
                    </div>;
                  })}</div>
              </fieldset>
            </>}
            {role === 'admin' && <div className="register-review"><ShieldCheck size={18} /><span>Les comptes administrateur sont également soumis à validation avant activation.</span></div>}
            <ErrorNote>{error}</ErrorNote>
            <button className="btn primary big" disabled={busy}>{busy ? 'Envoi…' : 'Envoyer la demande de compte'}</button>
          </form>
        </>}
      </section>
      <footer className="tracking-footer">Nio Far Logistic <span>·</span> Sénégal</footer>
    </main>
  );
}
