import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { backendUrl, buildCsp, buildDefines, cspInjectPlugin } from './build-config';
import { E2E_PORT } from './e2e/origin';

/**
 * Serves the pages under e2e/ that the browser tests open, with fake data and
 * no backend, under the app's own build constants and dev-server CSP. The
 * root is web/ so Tailwind finds the classes the app uses.
 */
export default defineConfig({
  root: __dirname,
  plugins: [
    react(),
    tailwindcss(),
    cspInjectPlugin(buildCsp(backendUrl, { allowLocalhost: true })),
  ],
  define: buildDefines,
  // Pre-bundle only what the test pages import, not the whole app's.
  optimizeDeps: { entries: ['e2e/*/index.html'] },
  server: { port: E2E_PORT, strictPort: true },
});
