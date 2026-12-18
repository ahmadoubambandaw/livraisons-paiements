import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { registerServiceWorker } from './pwa';

registerServiceWorker();

/* Après une mise en ligne, un onglet resté ouvert peut demander une partie de l'application qui
   n'existe plus : on recharge la page une fois pour récupérer la nouvelle version. */
window.addEventListener('vite:preloadError', (event) => {
  if (sessionStorage.getItem('reloaded-after-update')) return;
  sessionStorage.setItem('reloaded-after-update', '1');
  event.preventDefault();
  location.reload();
});
setTimeout(() => sessionStorage.removeItem('reloaded-after-update'), 10000);

createRoot(document.getElementById('root')).render(<App />);
