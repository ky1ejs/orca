import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { backendUrl, buildCsp, buildDefines, cspInjectPlugin } from './build-config.ts';
import { E2E_PORT } from './e2e/origin.ts';

/**
 * Serves the pages under e2e/ that the browser tests open, with fake data and
 * no backend, under the app's own build constants and dev-server CSP. The
 * root is web/ so Tailwind finds the classes the app uses.
 */
export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    react(),
    tailwindcss(),
    cspInjectPlugin(buildCsp(backendUrl, { allowLocalhost: true })),
    appAddresses(),
  ],
  define: buildDefines,
  // Pre-bundle only what the test pages import, not the whole app's.
  optimizeDeps: { entries: ['e2e/*/index.html'] },
  // The phone checks' server (vite.web.config.ts) starts at the same time
  // from the same root. With a shared cache, whichever optimizes last replaces
  // the other's pre-bundled files, and its pages then load nothing.
  cacheDir: 'node_modules/.vite-e2e',
  server: { port: E2E_PORT, strictPort: true },
});

/**
 * Serves the navigation page at the app's own addresses under the `orca`
 * workspace, as the Worker serves the app at any path.
 */
function appAddresses(): Plugin {
  return {
    name: 'e2e-app-addresses',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && /^\/orca(\/|\?|$)/.test(req.url)) req.url = '/e2e/navigation/index.html';
        next();
      });
    },
  };
}
