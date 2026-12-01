import { useState } from 'react';
import { Eye, EyeOff, Truck } from 'lucide-react';
import { api, setToken, DEMO } from '../api';
import { ErrorNote, Field, Tag } from '../ui';

export default function Login({ onDone }) {
  const [f, setF] = useState({ username: '', password: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/login/', { method: 'POST', body: f });
      setToken(r.token);
      onDone();
    } catch { setErr("Identifiant ou mot de passe incorrect. Vérifiez la saisie, ou demandez à l'administrateur de réinitialiser votre accès."); }
    finally { setBusy(false); }
  };
  return (
    <div className="login">
      <section className="login-side">
        <span className="brand"><Truck size={22} /> Livraisons</span>
        <div className="login-copy">
          <Tag tone="glow">Livraisons · paiements Wave et Orange Money</Tag>
          <h1>Chaque livraison suivie,<span className="accent">chaque franc rapproché</span></h1>
          <p>Le client paie par QR code directement à l'entreprise. Le livreur n'encaisse jamais, et chaque paiement reçu est associé à sa commande.</p>
        </div>
        <div className="login-facts">
          <div><b>0 F</b><span>en espèces chez le livreur</span></div>
          <div><b>5</b><span>étapes suivies par course</span></div>
          <div><b>2</b><span>moyens de paiement QR</span></div>
        </div>
      </section>
      <form className="login-form" onSubmit={submit}>
        <div><h2>Connexion</h2><p className="muted">Administrateur ou livreur, utilisez l'identifiant qui vous a été remis.</p></div>
        {DEMO && (
          <div className="demo-box">
            <b>Démo : choisissez un compte</b>
            <div className="demo-accounts">
              {[['admin', 'admin123', 'Administratrice'], ['moussa', 'livreur123', 'Livreur · Moussa'], ['fatou', 'livreur123', 'Livreuse · Fatou']].map(([u, p, l]) => (
                <button type="button" key={u} className="btn ghost small" onClick={() => setF({ username: u, password: p })}>{l}</button>
              ))}
            </div>
            <small>Données fictives, remises à zéro à chaque rechargement.</small>
          </div>
        )}
        <Field label="Identifiant">
          <input autoComplete="username" autoCapitalize="none" required value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        </Field>
        <Field label="Mot de passe">
          <div className="with-btn">
            <input type={show ? 'text' : 'password'} autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            <button type="button" className="icon" onClick={() => setShow(!show)} aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
          </div>
        </Field>
        <ErrorNote>{err}</ErrorNote>
        <button className="btn primary big" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
      </form>
    </div>
  );
}
