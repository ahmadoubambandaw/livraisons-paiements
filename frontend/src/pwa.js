/* Application installable et alertes téléphone (Web Push). */
import { api, DEMO } from './api';

let installEvent = null;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export function registerServiceWorker() {
  if (DEMO || !('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => null));
}

window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installEvent = event; emit(); });
window.addEventListener('appinstalled', () => { installEvent = null; emit(); });

export const onPwaChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const canPromptInstall = () => Boolean(installEvent);

export async function promptInstall() {
  if (!installEvent) return false;
  installEvent.prompt();
  const choice = await installEvent.userChoice.catch(() => null);
  installEvent = null; emit();
  return choice?.outcome === 'accepted';
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const toKey = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function enablePush() {
  if (!pushSupported()) throw new Error(isIos() && !isInstalled()
    ? 'Sur iPhone, installez d’abord l’application (Partager → « Sur l’écran d’accueil »), puis activez les alertes depuis l’icône.'
    : 'Ce navigateur ne gère pas les alertes. Utilisez Chrome sur Android.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Alertes refusées. Autorisez les notifications pour ce site dans les réglages du navigateur.');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const { public_key: key } = await api('/push/key/');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key) });
  await api('/push/subscribe/', { method: 'POST', body: sub.toJSON() });
  return sub;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/push/subscribe/', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => null);
  await sub.unsubscribe();
}
