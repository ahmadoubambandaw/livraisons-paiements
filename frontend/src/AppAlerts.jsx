import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { api, DEMO } from './api';
import { currentSubscription, enablePush, isIos, pushSupported } from './pwa';

/* Carte « Activer les alertes ». Disparaît une fois les alertes activées. */
export default function AppAlerts({ role = 'driver' }) {
  const [subscribed, setSubscribed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { currentSubscription().then((s) => setSubscribed(Boolean(s))).catch(() => setSubscribed(false)); }, []);
  if (DEMO || subscribed === null) return null;

  const showPush = !subscribed && (pushSupported() || isIos());
  if (!showPush && !msg) return null;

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
    <section className="app-alerts" aria-label="Alertes">
      <BellRing size={22} />
      <div>
        <b>Ne ratez plus aucune course</b>
        <span>Recevez une alerte sonore sur ce téléphone pour {what}, même application fermée.</span>
        <div className="app-alerts-actions">
          {showPush && <button className="btn primary small" disabled={busy} onClick={activate}><BellRing size={16} />{busy ? 'Activation…' : 'Activer les alertes'}</button>}
        </div>
        {msg && <span className="app-alerts-msg" role="status">{msg}</span>}
      </div>
    </section>
  );
}
