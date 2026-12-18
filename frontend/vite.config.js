import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/* Pages d'information du site (HTML statique, lisible directement par les moteurs de recherche).
   Chaque page est dans frontend/<chemin>/index.html et reçoit l'en-tête et le pied de page communs. */
const PAGES = [
  { path: 'faq', label: 'Questions fréquentes' },
  { path: 'devenir-livreur', label: 'Devenir livreur' },
  { path: 'a-propos', label: 'À propos et contact' },
  { path: 'conditions', label: 'Conditions générales' },
  { path: 'confidentialite', label: 'Confidentialité' },
  { path: 'mentions-legales', label: 'Mentions légales' },
];

const HEADER = `<header class="site-header">
  <a class="site-brand" href="/" aria-label="Nio Far Logistic, accueil"><img src="/icon-192.png" alt="" width="36" height="36" /><span><b>Nio Far</b><small>Logistic</small></span></a>
  <nav class="site-nav" aria-label="Navigation">
    <a href="/?commander">Commander</a>
    <a href="/?suivi">Suivre un colis</a>
    <a href="/faq/">FAQ</a>
  </nav>
</header>`;

const FOOTER = `<footer class="site-footer">
  <div class="site-footer-inner">
    <div><b>Nio Far Logistic</b><p>Livraison de colis à Dakar, suivie en direct.</p><p class="site-company" data-company-line></p></div>
    <nav aria-label="Pages d'information">
      ${PAGES.map((p) => `<a href="/${p.path}/">${p.label}</a>`).join('\n      ')}
    </nav>
  </div>
  <p class="site-copy">© <span data-year></span> Nio Far Logistic</p>
</footer>`;

/* Référencement : l'adresse publique du site (VITE_SITE_URL, sans « / » final) est écrite dans
   les pages (canonique, aperçus de liens, données structurées), robots.txt et sitemap.xml. */
function site(siteUrl) {
  return {
    name: 'nio-far-site',
    transformIndexHtml: (html) => html
      .replace('<!--SITE_HEADER-->', HEADER)
      .replace('<!--SITE_FOOTER-->', FOOTER)
      .replaceAll('__SITE_URL__', siteUrl),
    generateBundle() {
      const today = new Date().toISOString().slice(0, 10);
      const urls = ['/', ...PAGES.map((p) => `/${p.path}/`)];
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n` });
      this.emitFile({
        type: 'asset', fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${siteUrl}${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`,
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const siteUrl = (env.VITE_SITE_URL || 'https://mellifluous-kitsune-f6e2c2.netlify.app').replace(/\/+$/, '');
  const input = { main: resolve(__dirname, 'index.html') };
  for (const p of PAGES) input[p.path] = resolve(__dirname, p.path, 'index.html');
  return {
    plugins: [react(), site(siteUrl)],
    // Démo : un seul fichier JS, pour l'intégrer dans une page autonome
    build: process.env.VITE_DEMO ? { rollupOptions: { output: { inlineDynamicImports: true } } } : { rollupOptions: { input } },
    server: { proxy: { '/api': 'http://localhost:8000', '/media': 'http://localhost:8000' } },
  };
});
