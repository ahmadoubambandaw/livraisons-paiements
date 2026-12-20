import { useEffect, useState } from 'react';
import { Share } from 'lucide-react';
import { canPromptInstall, isInstalled, isIos, onPwaChange, promptInstall } from './pwa';

const DISMISS_KEY = 'installPromptDismissedAt';
const DISMISS_DAYS = 7;

const isDismissed = () => {
  const t = Number(localStorage.getItem(DISMISS_KEY) || 0);
  return Boolean(t) && Date.now() - t < DISMISS_DAYS * 86400000;
};

/* Fenêtre « Installer l'application » : même présentation sur web et mobile. */
export default function InstallPrompt() {
  const [, refresh] = useState(0);
  const [dismissed, setDismissed] = useState(isDismissed);
  useEffect(() => onPwaChange(() => refresh((n) => n + 1)), []);

  const native = canPromptInstall();
  const ios = isIos();
  if (dismissed || isInstalled() || !(native || ios)) return null;

  const later = () => { localStorage.setItem(DISMISS_KEY, String(Date.now())); setDismissed(true); };
  const install = async () => { if (native) { const ok = await promptInstall(); if (ok) setDismissed(true); } else later(); };

  return (
    <div className="install-prompt-overlay" role="dialog" aria-modal="true" aria-labelledby="install-prompt-title">
      <div className="install-prompt-card">
        <h2 id="install-prompt-title">Installer Nio Far Logistic</h2>
        {native
          ? <p>Installez notre application pour une meilleure expérience.</p>
          : <p>Sur iPhone : touchez <Share size={14} /> « Partager » puis « Sur l’écran d’accueil ».</p>}
        <div className="install-prompt-actions">
          <button type="button" className="btn ghost" onClick={later}>Plus tard</button>
          <button type="button" className="btn primary" onClick={install}>{native ? 'Installer' : 'Compris'}</button>
        </div>
      </div>
    </div>
  );
}
