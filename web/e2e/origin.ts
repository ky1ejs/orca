/** Where vite.e2e.config.ts serves the pages under e2e/. */
export const E2E_PORT = Number(process.env.ORCA_E2E_PORT ?? 5175);
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`;

/**
 * Where the phone checks serve the web app itself (vite.web.config.ts), and the
 * backend address it is built with. Nothing listens there: the checks answer
 * its calls from recorded responses.
 */
export const PHONE_PORT = Number(process.env.ORCA_PHONE_E2E_PORT ?? 5176);
export const PHONE_ORIGIN = `http://localhost:${PHONE_PORT}`;
export const PHONE_BACKEND_ORIGIN = 'http://127.0.0.1:5177';
