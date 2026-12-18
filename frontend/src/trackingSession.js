/* Retient la dernière commande suivie sur ce téléphone, pour rouvrir le suivi sans tout ressaisir. */
const KEY = 'noofaar-suivi';

export function rememberTracking(orderId, phone) {
  try { localStorage.setItem(KEY, JSON.stringify({ order_id: String(orderId), phone })); } catch { /* navigation privée */ }
}

export function rememberedTracking(orderId) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    return saved && (!orderId || saved.order_id === String(orderId)) ? saved : null;
  } catch { return null; }
}
