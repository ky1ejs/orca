import { execSync } from 'node:child_process';
import type { Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };

/**
 * Build settings shared by the desktop renderer (electron.vite.config.ts) and
 * the web app (vite.web.config.ts).
 */

export const backendUrl = process.env.VITE_BACKEND_URL || 'https://orca-api.fly.dev';

export const buildDefines = {
  __APP_VERSION__: JSON.stringify(pkg.version),
  __GIT_HASH__: JSON.stringify(execSync('git rev-parse --short HEAD').toString().trim()),
  __BACKEND_URL__: JSON.stringify(backendUrl),
};

interface CspOptions {
  /** The desktop app also talks to a local backend and daemon during development. */
  allowLocalhost: boolean;
}

export function buildCsp(backend: string, { allowLocalhost }: CspOptions): string {
  const wsBackend = backend.replace(/^http/, 'ws');
  const connectSrc = [
    "'self'",
    ...(allowLocalhost ? ['http://localhost:*', 'ws://localhost:*'] : []),
    backend,
    wsBackend,
    process.env.VITE_ATTACHMENT_ORIGIN || 'https://*.tigris.dev',
  ].join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
}

/**
 * Writes the CSP into the renderer's index.html (the `__CSP_CONTENT__`
 * placeholder), so connect-src tracks the backend URL the build targets.
 */
export function cspInjectPlugin(csp: string): Plugin {
  return {
    name: 'orca:csp-inject',
    transformIndexHtml(html: string) {
      return html.replace('__CSP_CONTENT__', csp);
    },
  };
}
