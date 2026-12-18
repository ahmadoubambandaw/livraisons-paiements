export const DEMO = !!import.meta.env.VITE_DEMO;
// En production, sans VITE_API_URL, on vise quand même l'API Render (sinon les requêtes partent vers Netlify).
const BASE = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://livraisons-api.onrender.com/api' : '/api');

/* Jeton de connexion : localStorage si disponible, sinon mémoire (navigation privée, démo). */
let memToken = null;
export const token = () => { if (DEMO) return memToken; try { return localStorage.getItem('token'); } catch { return memToken; } };
export const setToken = (t) => { memToken = t; if (!DEMO) try { localStorage.setItem('token', t); } catch { /* mémoire seulement */ } };
export const clearToken = () => { memToken = null; if (DEMO) import('./demo').then((m) => m.demoLogout()); else try { localStorage.removeItem('token'); } catch { /* rien */ } };

export async function api(path, opts = {}) {
  if (DEMO) return (await import('./demo')).demoApi(path, opts);
  const { method = 'GET', body } = opts;
  let r;
  try {
    r = await fetch(BASE + path, {
      method,
      headers: { ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(token() ? { Authorization: 'Token ' + token() } : {}) },
      body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
    });
  } catch {
    throw new Error('Serveur injoignable. Vérifiez votre connexion internet, puis réessayez dans une minute.');
  }
  if (r.status === 401 && token()) { clearToken(); location.reload(); }
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) {
    const msg = data?.detail || (data && Object.entries(data).map(([k, v]) => `${k}: ${v}`).join(' · '));
    if (msg) throw new Error(msg);
    if (r.status >= 500) throw new Error(`Le serveur redémarre ou rencontre un problème (erreur ${r.status}). Réessayez dans une minute.`);
    throw new Error(r.statusText || `Erreur ${r.status}`);
  }
  return data;
}

export const apiUrl = (path) => BASE + path;

/* Téléchargement d'un fichier protégé (reçu, relevé) avec le jeton de connexion. */
export async function downloadFile(path, fallbackName = 'document.pdf') {
  const r = await fetch(BASE + path, { headers: token() ? { Authorization: 'Token ' + token() } : {} })
    .catch(() => { throw new Error('Serveur injoignable. Réessayez dans une minute.'); });
  if (!r.ok) {
    const data = await r.json().catch(() => null);
    throw new Error(data?.detail || `Erreur ${r.status}`);
  }
  const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
