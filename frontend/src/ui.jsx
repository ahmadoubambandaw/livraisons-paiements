import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X, CheckCircle2, AlertCircle, Inbox, Minus, Plus, Route } from 'lucide-react';
import { api } from './api';

/* ---------- Formatage ---------- */
export const money = (n) => Number(n || 0).toLocaleString('fr-FR') + ' F';
export const dateTime = (d) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const timeAgo = (d) => {
  const s = (Date.now() - new Date(d)) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return dateTime(d);
};
export const userName = (u) => (u ? [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username : '—');
export const initials = (u) => userName(u).split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();

/* Lien Google Maps : coordonnées GPS exactes si on les a, sinon l'adresse saisie. */
export const mapsUrl = (latitude, longitude, address) => (
  latitude != null && longitude != null
    ? `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address || '')}`
);
export function MapLink({ latitude, longitude, address, children }) {
  const hasPoint = latitude != null && longitude != null;
  if (!hasPoint && !address) return null;
  return (
    <a className="maps-link" href={mapsUrl(latitude, longitude, address)} target="_blank" rel="noreferrer">
      {children || 'Voir sur Google Maps'}
      {hasPoint && <small>{Number(latitude).toFixed(6)}, {Number(longitude).toFixed(6)}</small>}
    </a>
  );
}

/* Lien d'itinéraire (trajet routier, pas juste un point) : coordonnées GPS exactes des deux bouts.
   Sans origine, Google Maps part automatiquement de la position actuelle de qui clique (idéal pour le livreur).
   Sans coordonnées de destination, on retombe sur l'adresse saisie. */
export const directionsUrl = (originLat, originLng, destLat, destLng, destAddress) => {
  const destination = destLat != null && destLng != null ? `${destLat},${destLng}` : (destAddress || '');
  const params = new URLSearchParams({ api: '1', destination, travelmode: 'driving' });
  if (originLat != null && originLng != null) params.set('origin', `${originLat},${originLng}`);
  return `https://www.google.com/maps/dir/?${params.toString()}`;
};
export function RouteLink({ originLatitude, originLongitude, destLatitude, destLongitude, destAddress, children }) {
  if (destLatitude == null && destLongitude == null && !destAddress) return null;
  return (
    <a className="maps-link route-link" href={directionsUrl(originLatitude, originLongitude, destLatitude, destLongitude, destAddress)} target="_blank" rel="noreferrer">
      <Route size={14} />{children || 'Itinéraire'}
    </a>
  );
}

export const LABELS = {
  pending: 'En attente', confirmed: 'Payée', matched: 'Rapprochée', to_check: 'À vérifier',
  unidentified: 'Non identifiée', failed: 'Échec', refunded: 'Remboursée', created: 'Créée',
  assigned: 'Attribuée', picked_up: 'Récupérée', on_the_way: 'En route', delivered: 'Livrée',
  cancelled: 'Annulée',
};
const TONE = {
  confirmed: 'ok', matched: 'ok', delivered: 'ok', pending: 'wait', to_check: 'check', unidentified: 'check',
  failed: 'bad', cancelled: 'bad', refunded: 'neutral', created: 'neutral', assigned: 'info', picked_up: 'info', on_the_way: 'info',
};
export const Badge = ({ s, children }) => <span className={'badge t-' + (TONE[s] || 'neutral')}>{children || LABELS[s] || s}</span>;
export const PROVIDERS = { wave: 'Wave', orange_money: 'Orange Money' };
export const Provider = ({ p }) => <span className={'provider p-' + p}>{PROVIDERS[p] || p}</span>;

export function BrandWatermark({ className }) {
  return (
    <div className={'brand-watermark ' + className} aria-hidden="true">
      <div className="brand-watermark-track">
        {[0, 1, 2, 3].map((item) => <span key={item}>Nio Far Logistic</span>)}
      </div>
    </div>
  );
}

/* ---------- Données ---------- */
export function useLoad(path) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => (path ? api(path).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)) : null), [path]);
  useEffect(() => { load(); }, [load]);
  return [data, load, err];
}

/* ---------- Toasts ---------- */
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, tone = 'ok') => {
    const id = Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={'toast ' + t.tone}>
            {t.tone === 'ok' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}{t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Panneau latéral (drawer) ---------- */
export function Drawer({ open, onClose, title, children, footer, wide }) {
  const ref = useRef();
  useEffect(() => {
    if (!open) return;
    const k = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    ref.current?.querySelector('input,select,textarea,button:not(.icon)')?.focus();
    return () => document.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside ref={ref} className={'drawer' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="drawer-head"><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Fermer"><X size={20} /></button></div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </div>
  );
}

/* ---------- Confirmation ---------- */
export function Confirm({ open, title, text, confirm = 'Confirmer', danger, onCancel, onConfirm }) {
  if (!open) return null;
  return (
    <div className="overlay center" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" role="alertdialog" aria-modal="true">
        <h3>{title}</h3><p className="muted">{text}</p>
        <div className="actions"><button className="btn ghost" onClick={onCancel}>Annuler</button>
          <button className={'btn ' + (danger ? 'danger' : 'primary')} onClick={onConfirm} autoFocus>{confirm}</button></div>
      </div>
    </div>
  );
}

/* Panneau repliable (carte + barre latérale façon « marketplace ») */
export function Panel({ icon: Icon, title, defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="panel">
      <button type="button" className="panel-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="panel-title">{Icon && <Icon size={16} />}{title}</span>
        <span className="panel-toggle" aria-hidden="true">{open ? <Minus size={13} /> : <Plus size={13} />}</span>
      </button>
      {open && <div className="panel-body">{children}</div>}
    </section>
  );
}

/* ---------- Divers ---------- */
export const Field = ({ label, hint, children }) => (
  <label className="field"><span className="field-label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>
);
export const Empty = ({ title, text, action, icon: Icon = Inbox }) => (
  <div className="empty"><Icon size={28} strokeWidth={1.5} /><b>{title}</b>{text && <p>{text}</p>}{action}</div>
);
export const Skeleton = ({ rows = 4 }) => <div className="skeleton">{Array.from({ length: rows }, (_, i) => <div key={i} />)}</div>;
export const ErrorNote = ({ children }) => (children ? <p className="error-note"><AlertCircle size={16} />{children}</p> : null);
export const Avatar = ({ u, size = 32 }) => <span className="avatar" style={{ width: size, height: size }}>{initials(u)}</span>;

export function Chips({ value, onChange, options }) {
  return (
    <div className="chips" role="tablist">
      {options.map(([v, label, count]) => (
        <button key={v} role="tab" aria-selected={value === v} className={'chip' + (value === v ? ' on' : '')} onClick={() => onChange(v)}>
          {label}{count != null && <span className="count">{count}</span>}
        </button>
      ))}
    </div>
  );
}

/* Rail de livraison : la signature visuelle de l'app */
export const FLOW = ['created', 'assigned', 'picked_up', 'on_the_way', 'delivered'];
export function Rail({ status, compact }) {
  const failed = status === 'failed' || status === 'cancelled';
  const idx = failed ? -1 : status === 'delivered' ? FLOW.length : FLOW.indexOf(status);
  return (
    <ol className={'rail' + (compact ? ' compact' : '') + (failed ? ' failed' : '')} aria-label={'Livraison : ' + LABELS[status]}>
      {FLOW.map((s, i) => (
        <li key={s} className={i < idx ? 'done' : i === idx ? 'now' : ''}><span className="dot" />{!compact && <span className="lbl">{LABELS[s]}</span>}</li>
      ))}
    </ol>
  );
}

/* ---------- Style « app de livraison » ---------- */
export const Tag = ({ children, tone }) => <span className={'tag' + (tone ? ' ' + tone : '')}>{children}</span>;

/* Titre en deux lignes : la seconde en couleur de marque */
export const PageHead = ({ tag, title, accent, children }) => (
  <div className="page-head">
    <div>{tag && <Tag>{tag}</Tag>}<h1>{title}{accent && <span className="accent">{accent}</span>}</h1></div>
    {children && <div className="page-actions">{children}</div>}
  </div>
);

export const STEP_HINT = {
  created: 'Commande enregistrée, en attente de livreur',
  assigned: 'Le livreur a reçu la mission',
  picked_up: 'Colis récupéré à la boutique',
  on_the_way: 'Le livreur roule vers le client',
  delivered: 'Colis remis au client',
};
const hhmm = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/* Jalons verticaux : pastille pleine = franchi, contour = à venir */
export function Steps({ status, events = [], createdAt, byId = {}, dark }) {
  const failed = status === 'failed' || status === 'cancelled';
  const at = (s) => [...events].reverse().find((e) => e.status === s);
  const reached = failed ? FLOW.filter((s) => s === 'created' || at(s)) : FLOW.slice(0, (status === 'delivered' ? FLOW.length : FLOW.indexOf(status) + 1));
  const rows = FLOW.map((s) => ({ s, ev: at(s), done: reached.includes(s), now: !failed && s === status }));
  const fail = failed && (at('failed') || at('cancelled'));
  return (
    <ol className={'steps' + (dark ? ' dark' : '')}>
      {rows.map(({ s, ev, done, now }) => (
        <li key={s} className={(done ? 'done' : '') + (now ? ' now' : '')}>
          <span className="pin" aria-hidden="true" />
          <div><b>{LABELS[s]}</b>{(ev || (s === 'created' && createdAt)) && <time>{hhmm(ev ? ev.created_at : createdAt)}</time>}
            <small>{ev?.note ? `« ${ev.note} »` : STEP_HINT[s]}{ev?.author && byId[ev.author] ? ` · ${userName(byId[ev.author])}` : ''}</small>
            {ev?.proof && <a href={ev.proof} target="_blank" rel="noreferrer"><img className="proof" src={ev.proof} alt="Preuve de livraison" /></a>}
          </div>
        </li>
      ))}
      {fail && <li className="done bad"><span className="pin" aria-hidden="true" /><div><b>{LABELS[fail.status]}</b><time>{hhmm(fail.created_at)}</time><small>{fail.note || (fail.status === 'cancelled' ? 'Commande annulée' : 'Le livreur a signalé un échec')}</small></div></li>}
    </ol>
  );
}
