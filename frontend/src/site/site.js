/* Pages d'information : année du pied de page et coordonnées de l'entreprise (« Reçus et relevés »). */
import './site.css';

document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });

const API = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');

fetch(API + '/public/company/')
  .then((r) => (r.ok ? r.json() : null))
  .then((info) => {
    if (!info) return;
    // Champ renseigné : il remplace le texte par défaut. Champ vide : le texte par défaut reste.
    document.querySelectorAll('[data-company]').forEach((el) => {
      const value = (info[el.dataset.company] || '').trim();
      if (!value) return;
      if (el.dataset.company === 'phone') el.innerHTML = `<a href="tel:${value.replace(/[^\d+]/g, '')}">${escapeHtml(value)}</a>`;
      else if (el.dataset.company === 'email') el.innerHTML = `<a href="mailto:${escapeHtml(value)}">${escapeHtml(value)}</a>`;
      else el.textContent = value;
    });
    document.querySelectorAll('[data-company-row]').forEach((row) => {
      if ((info[row.dataset.companyRow] || '').trim()) row.hidden = false;
    });
    const line = [info.address, info.phone, info.email].filter((v) => (v || '').trim()).join(' · ');
    document.querySelectorAll('[data-company-line]').forEach((el) => { el.textContent = line; });
  })
  .catch(() => null);

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
