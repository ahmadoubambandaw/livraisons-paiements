import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Démo : un seul fichier JS, pour l'intégrer dans une page autonome
  build: process.env.VITE_DEMO ? { rollupOptions: { output: { inlineDynamicImports: true } } } : {},
  server: { proxy: { '/api': 'http://localhost:8000', '/media': 'http://localhost:8000' } },
});
