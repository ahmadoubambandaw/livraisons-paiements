import { useState } from 'react';
import { Eye, EyeOff, Truck } from 'lucide-react';
import { api } from '../api';
import { ErrorNote, Field } from '../ui';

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
      localStorage.setItem('token', r.token);
      onDone();
    } catch { setErr("Identifiant ou mot de passe incorrect. Vérifiez la saisie, ou demandez à l'administrateur de réinitialiser votre accès."); }
    finally { setBusy(false); }
  };
  return (
    <div className="login">
      <section className="login-side">
        <span className="brand"><Truck size={22} /> Livraisons</span>
        <h1>Chaque livraison,<br />chaque franc, au même endroit.</h1>
        <p>Le client paie par QR code Wave ou Orange Money directement à l'entreprise. Le livreur n'encaisse jamais, et chaque paiement est rapproché d'une commande.</p>
      </section>
      <form className="login-form" onSubmit={submit}>
        <h2>Connexion</h2>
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
