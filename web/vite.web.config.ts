import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { backendUrl, buildCsp, buildDefines, cspInjectPlugin } from './build-config.ts';

/**
 * The web app: the same React renderer as the desktop app, built as a static
 * site that talks to the hosted backend. Desktop-only features (terminals,
 * worktrees, the daemon) switch off because `window.orca` doesn't exist.
 * Deployed to Cloudflare by .github/workflows/deploy-web-app.yml.
 */

const OUT_DIR = resolve(import.meta.dirname, 'dist/web');

/**
 * Page addresses start with a workspace slug, and a slug can't start with `_`,
 * so no page's address can fall under the scripts' folder.
 */
const ASSETS_DIR = '_assets';

/**
 * Response headers for Cloudflare's static assets (the `_headers` file).
 * frame-ancestors only works as a header, not in the page's meta CSP.
 */
function securityHeadersPlugin(csp: string): Plugin {
  const headers = [
    '/*',
    `  Content-Security-Policy: ${csp}; frame-ancestors 'none'; form-action 'self'`,
    '  X-Frame-Options: DENY',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
    `/${ASSETS_DIR}/*`,
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n');
  return {
    name: 'orca:security-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: headers });
    },
  };
}

export default defineConfig(({ command }) => {
  if (command === 'build' && process.env.VITE_AUTH_TOKEN) {
    // The browser app falls back to this token in development. A production
    // build must never contain one: anyone who loads the site could read it.
    throw new Error('Unset VITE_AUTH_TOKEN before building the web app.');
  }

  // A dev server may also talk to a local backend; the deployed site only
  // talks to the backend it was built for.
  const csp = buildCsp(backendUrl, { allowLocalhost: command === 'serve' });

  return {
    root: resolve(import.meta.dirname, 'src/renderer'),
    // The dev server reads web/.env like the desktop app does. A build reads
    // the process environment only, so a local .env with a dev token can't
    // end up in the bundle.
    envDir: command === 'serve' ? import.meta.dirname : false,
    plugins: [react(), tailwindcss(), cspInjectPlugin(csp), securityHeadersPlugin(csp)],
    define: buildDefines,
    build: {
      // Vite 7's default. Vite 8 raised it (Safari 16.4, Chrome 111, Firefox
      // 114), which leaves Safari 16.0 to 16.3 with a blank page instead of
      // only older-looking styles.
      target: ['chrome107', 'edge107', 'firefox104', 'safari16'],
      outDir: OUT_DIR,
      assetsDir: ASSETS_DIR,
      emptyOutDir: true,
    },
    server: { port: 5174 },
  };
});
