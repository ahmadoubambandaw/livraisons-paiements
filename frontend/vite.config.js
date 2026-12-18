import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/* Référencement : l'adresse publique du site (VITE_SITE_URL, sans « / » final) est écrite dans
   index.html (canonique, aperçus de liens, données structurées), robots.txt et sitemap.xml. */
function seo(siteUrl) {
  return {
    name: 'nio-far-seo',
    transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', siteUrl),
    generateBundle() {
      const today = new Date().toISOString().slice(0, 10);
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n` });
      this.emitFile({
        type: 'asset', fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${siteUrl}/</loc><lastmod>${today}</lastmod></url>\n</urlset>\n`,
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const siteUrl = (env.VITE_SITE_URL || 'https://mellifluous-kitsune-f6e2c2.netlify.app').replace(/\/+$/, '');
  return {
    plugins: [react(), seo(siteUrl)],
    // Démo : un seul fichier JS, pour l'intégrer dans une page autonome
    build: process.env.VITE_DEMO ? { rollupOptions: { output: { inlineDynamicImports: true } } } : {},
    server: { proxy: { '/api': 'http://localhost:8000', '/media': 'http://localhost:8000' } },
  };
});
