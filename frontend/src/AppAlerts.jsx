import { useEffect, useState } from 'react';
import { BellRing, Download, Share } from 'lucide-react';
import { api, DEMO } from './api';
import { canPromptInstall, currentSubscription, enablePush, isInstalled, isIos, onPwaChange, promptInstall, pushSupported } from './pwa';

/* Carte « Installer l'application » + « Activer les alertes ». Disparaît quand tout est fait. */
export default function AppAlerts({ role = 'driver' }) {
  const [, refresh] = useState(0);
  const [subscribed, setSubscribed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => onPwaChange(() => refresh((n) => n + 1)), []);
  useEffect(() => { currentSubscription().then((s) => setSubscribed(Boolean(s))).catch(() => setSubscribed(false)); }, []);
  if (DEMO || subscribed === null) return null;

  const installed = isInstalled();
  const showInstall = !installed && (canPromptInstall() || isIos());
  const showPush = !subscribed && (pushSupported() || isIos());
  if (!showInstall && !showPush && !msg) return null;

  const activate = async () => {
    setBusy(true); setMsg('');
    try {
      await enablePush();
      setSubscribed(true);
      await api('/push/test/', { method: 'POST' }).catch(() => null);
      setMsg('Alertes activées ✅ Une alerte de test vient d’être envoyée.');
    } catch (x) { setMsg(x.message); } finally { setBusy(false); }
  };
  const what = role === 'driver' ? 'chaque nouvelle course proposée' : 'chaque nouvelle commande client';
  return (
    <section className="app-alerts" aria-label="Application et alertes">
      <BellRing size={22} />
      <div>
        <b>{showPush ? 'Ne ratez plus aucune course' : 'Application Nio Far'}</b>
        <span>{showPush ? `Recevez une alerte sonore sur ce téléphone pour ${what}, même application fermée.` : 'Ajoutez l’application à votre écran d’accueil.'}</span>
        {showInstall && isIos() && !canPromptInstall() && <span className="app-alerts-ios"><Share size={14} /> Sur iPhone : touchez « Partager » puis « Sur l’écran d’accueil ».</span>}
        <div className="app-alerts-actions">
          {showInstall && canPromptInstall() && <button className="btn ghost small" onClick={() => promptInstall()}><Download size={16} />Installer l’application</button>}
          {showPush && <button className="btn primary small" disabled={busy} onClick={activate}><BellRing size={16} />{busy ? 'Activation…' : 'Activer les alertes'}</button>}
        </div>
        {msg && <span className="app-alerts-msg" role="status">{msg}</span>}
      </div>
    </section>
  );
}
