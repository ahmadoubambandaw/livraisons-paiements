import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { LayoutGrid, Package, ArrowRightLeft, Users, QrCode, ScrollText, LogOut, Truck, Sparkles, MapPin, Banknote, BarChart3, Wallet, FileText } from 'lucide-react';
import { api, token, clearToken, DEMO } from './api';
import { ToastProvider, Avatar, BrandWatermark, userName, useLoad } from './ui';
import InstallPrompt from './InstallPrompt';
import Login from './pages/Login';
const Register = lazy(() => import('./pages/Register'));
const Tracking = lazy(() => import('./pages/Tracking'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Orders = lazy(() => import('./pages/Orders'));
const Transactions = lazy(() => import('./pages/Transactions'));
const Team = lazy(() => import('./pages/Team'));
const Accounts = lazy(() => import('./pages/Accounts'));
const Journal = lazy(() => import('./pages/Journal'));
const Driver = lazy(() => import('./pages/Driver'));
const Assistant = lazy(() => import('./pages/Assistant'));
const PublicOrder = lazy(() => import('./pages/PublicOrder'));
const PickupLocation = lazy(() => import('./pages/PickupLocation'));
const DeliveryZones = lazy(() => import('./pages/DeliveryZones'));
const Stats = lazy(() => import('./pages/Stats'));
const Earnings = lazy(() => import('./pages/Earnings'));
const Documents = lazy(() => import('./pages/Documents'));

const NAV = [
  ['dash', 'Accueil', LayoutGrid], ['orders', 'Commandes', Package], ['stats', 'Statistiques', BarChart3], ['tx', 'Transactions', ArrowRightLeft],
  ['earnings', 'Gains livreurs', Wallet], ['docs', 'Reçus et relevés', FileText],
  ['pickup', 'Point de collecte', MapPin], ['zones', 'Zones et tarifs', Banknote], ['team', 'Livreurs', Users], ['acc', 'Comptes', QrCode], ['log', 'Journal', ScrollText],
  ['assistant', 'Assistant IA', Sparkles],
];

/* Robots des moteurs de recherche et des aperçus de liens : pas d'écran d'accueil animé. */
const IS_BOT = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|lighthouse|preview/i.test(navigator.userAgent);

/* Titre et indexation des pages publiques : seule l'accueil client est à indexer. */
const PUBLIC_TITLES = {
  login: 'Nio Far Logistic — Livraison de colis à Dakar, suivie en direct',
  order: 'Commander une livraison à Dakar · Nio Far Logistic',
  tracking: 'Suivre un colis · Nio Far Logistic',
  assistant: 'Aide et assistance · Nio Far Logistic',
  register: 'Devenir livreur à Dakar · Nio Far Logistic',
};
function setRobots(content) {
  let tag = document.querySelector('meta[name="robots"]');
  if (!tag) { tag = document.createElement('meta'); tag.name = 'robots'; document.head.appendChild(tag); }
  tag.content = content;
}

/* Navigation simple par hash (#orders?delivery=failed) : le bouton retour du navigateur fonctionne. */
const readHash = () => {
  const [page, qs] = location.hash.slice(1).split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  if (params.open) params.open = Number(params.open);
  return { page: page || 'dash', params };
};
function useRoute() {
  const [r, setR] = useState(DEMO ? { page: 'dash', params: {} } : readHash);
  useEffect(() => { if (DEMO) return; const f = () => setR(readHash()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const go = useCallback((page, params = {}) => {
    if (DEMO) { setR({ page, params: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== 'all')) }); return; }
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== 'all')).toString();
    location.hash = page + (qs ? '?' + qs : '');
  }, []);
  return [r, go];
}

function Admin({ me, out }) {
  const [{ page, params }, go] = useRoute();
  const [txs, reloadTx] = useLoad('/transactions/');
  useEffect(() => { const t = setInterval(reloadTx, 30000); return () => clearInterval(t); }, [reloadTx]);
  useEffect(() => { reloadTx(); }, [page, params.open, reloadTx]);
  const badge = { tx: (txs || []).filter((t) => ['to_check', 'unidentified'].includes(t.status)).length };
  const P = { dash: Dashboard, orders: Orders, tx: Transactions, pickup: PickupLocation, zones: DeliveryZones, stats: Stats, earnings: Earnings, docs: Documents, team: Team, acc: Accounts, log: Journal, assistant: Assistant }[page] || Dashboard;
  useEffect(() => { document.title = (NAV.find(([k]) => k === page)?.[1] || 'Accueil') + ' · Nio Far Logistic'; window.scrollTo(0, 0); }, [page]);
  useEffect(() => { if (DEMO) document.title = 'Nio Far Logistic · démo'; }, [page]);
  return (
    <div className="shell">
      <BrandWatermark className="brand-watermark-admin" />
      <aside className="sidebar">
        <span className="brand"><Truck size={20} /> Nio Far Logistic</span>
        <nav aria-label="Navigation principale">
          {NAV.map(([k, label, Icon]) => (
            <a key={k} href={'#' + k} onClick={(e) => { e.preventDefault(); go(k); }} className={page === k ? 'on' : ''} aria-current={page === k ? 'page' : undefined}>
              <Icon size={19} /><span>{label}</span>{badge[k] > 0 && <span className="nav-badge">{badge[k]}</span>}
            </a>
          ))}
        </nav>
        <div className="me"><Avatar u={me} /><span>{userName(me)}<small>Administrateur</small></span>
          <button className="icon" onClick={out} aria-label="Se déconnecter" title="Se déconnecter"><LogOut size={18} /></button></div>
      </aside>
      <main className="content"><Suspense fallback={<div className="page-loading" role="status" aria-label="Chargement" />}><P me={me} go={go} params={params} setParams={(p) => go(page, p)} key={page} /></Suspense></main>
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState(null);
  const [ready, setReady] = useState(false);
  const [showSplash, setShowSplash] = useState(!IS_BOT);
  const [publicPage, setPublicPage] = useState(() => {
    // Liens directs depuis les pages d'information : /?commander, /?suivi, /?aide, /?inscription
    const q = new URLSearchParams(location.search);
    if (q.has('suivi')) return 'tracking';
    if (q.has('commander')) return 'order';
    if (q.has('aide')) return 'assistant';
    if (q.has('inscription')) return 'register';
    return 'login';
  });
  const boot = useCallback(() => {
    if (!token()) return setReady(true);
    api('/me/').then(setMe).catch(() => clearToken()).finally(() => setReady(true));
  }, []);
  useEffect(boot, [boot]);
  useEffect(() => {
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 450 : 2400;
    const timer = setTimeout(() => setShowSplash(false), delay);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (me || DEMO) { setRobots('noindex'); return; }
    document.title = PUBLIC_TITLES[publicPage] || PUBLIC_TITLES.login;
    setRobots(publicPage === 'login' ? 'index, follow' : 'noindex');
  }, [me, publicPage]);
  const backHome = () => { if (location.search) history.replaceState({}, '', location.pathname + location.hash); setPublicPage('login'); };
  const out = () => { clearToken(); if (!DEMO) location.hash = ''; setMe(null); };
  if (showSplash) return (
    <div className="app-splash" role="status" aria-label="Nio Far Logistic démarre">
      <div className="splash-glow" aria-hidden="true" />
      <div className="splash-content">
        <div className="splash-logo">
          <img src="/noo-faar-logo.jpeg" alt="Nio Far Logistic" />
        </div>
        <p>Ancrée au Sénégal. En mouvement avec vous.</p>
        <span className="splash-progress" aria-hidden="true"><i /></span>
      </div>
    </div>
  );
  if (!ready) return null;
  return (
    <ToastProvider>
      {!DEMO && <InstallPrompt />}
      <Suspense fallback={<div className="page-loading" role="status" aria-label="Chargement" />}>
      {!me ? publicPage === 'tracking' ? <Tracking onBack={() => { const url = new URL(location.href); url.searchParams.delete('suivi'); history.replaceState({}, '', url); setPublicPage('login'); }} />
        : publicPage === 'assistant' ? <Assistant isPublic onBack={backHome} />
        : publicPage === 'order' ? <PublicOrder onBack={backHome} />
        : publicPage === 'register' ? <Register onBack={backHome} />
          : <Login onDone={() => { setPublicPage('login'); setReady(false); boot(); }} onTrack={() => setPublicPage('tracking')} onRegister={() => setPublicPage('register')} onAssistant={() => setPublicPage('assistant')} onOrder={() => setPublicPage('order')} />
        : me.role === 'admin' ? <Admin me={me} out={out} />
          : <>
            <header className="topbar"><span className="brand"><Truck size={20} /> Nio Far Logistic</span>
              <button className="icon" onClick={out} aria-label="Se déconnecter"><LogOut size={20} /></button></header>
            <Driver me={me} />
          </>}
      </Suspense>
    </ToastProvider>
  );
}
