const BASE = import.meta.env.VITE_API_URL || '/api';
export const token = () => localStorage.getItem('token');

export async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(BASE + path, {
    method,
    headers: { ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(token() ? { Authorization: 'Token ' + token() } : {}) },
    body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
  });
  if (r.status === 401 && token()) { localStorage.removeItem('token'); location.reload(); }
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) {
    const msg = data?.detail || (data && Object.entries(data).map(([k, v]) => `${k}: ${v}`).join(' · '));
    throw new Error(msg || r.statusText);
  }
  return data;
}
