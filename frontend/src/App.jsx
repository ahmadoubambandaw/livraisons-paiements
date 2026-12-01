import { useCallback, useEffect, useState } from 'react';
import { LayoutGrid, Package, ArrowRightLeft, Users, QrCode, ScrollText, LogOut, Truck } from 'lucide-react';
import { api, token, clearToken, DEMO } from './api';
import { ToastProvider, Avatar, userName, useLoad } from './ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Orders from './pages/Orders';
import Transactions from './pages/Transactions';
import Team from './pages/Team';
import Accounts from './pages/Accounts';
import Journal from './pages/Journal';
import Driver from './pages/Driver';

const NAV = [
  ['dash', 'Accueil', LayoutGrid], ['orders', 'Commandes', Package], ['tx', 'Transactions', ArrowRightLeft],
  ['team', 'Livreurs', Users], ['acc', 'Comptes', QrCode], ['log', 'Journal', ScrollText],
];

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
  const P = { dash: Dashboard, orders: Orders, tx: Transactions, team: Team, acc: Accounts, log: Journal }[page] || Dashboard;
  useEffect(() => { document.title = (NAV.find(([k]) => k === page)?.[1] || 'Accueil') + ' · Livraisons'; window.scrollTo(0, 0); }, [page]);
  useEffect(() => { if (DEMO) document.title = 'Livraisons · démo'; }, [page]);
  return (
    <div className="shell">
      <aside className="sidebar">
        <span className="brand"><Truck size={20} /> Livraisons</span>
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
      <main className="content"><P me={me} go={go} params={params} setParams={(p) => go(page, p)} key={page} /></main>
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState(null);
  const [ready, setReady] = useState(false);
  const boot = useCallback(() => {
    if (!token()) return setReady(true);
    api('/me/').then(setMe).catch(() => clearToken()).finally(() => setReady(true));
  }, []);
  useEffect(boot, [boot]);
  const out = () => { clearToken(); if (!DEMO) location.hash = ''; setMe(null); };
  if (!ready) return null;
  return (
    <ToastProvider>
      {!me ? <Login onDone={() => { setReady(false); boot(); }} />
        : me.role === 'admin' ? <Admin me={me} out={out} />
          : <>
            <header className="topbar"><span className="brand"><Truck size={20} /> Livraisons</span>
              <button className="icon" onClick={out} aria-label="Se déconnecter"><LogOut size={20} /></button></header>
            <Driver me={me} />
          </>}
    </ToastProvider>
  );
}
