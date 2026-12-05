import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves the site under /<repository>/. The deploy workflow sets
// BOXWRIGHT_BASE accordingly; locally the app is served from the root.
const base = process.env.BOXWRIGHT_BASE ?? '/';

export default defineConfig({
  base,
  plugins: [react()],
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  worker: {
    format: 'es',
  },
});
