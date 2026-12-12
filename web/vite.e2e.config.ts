import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Serves the pages under e2e/ that the browser tests open, with fake data and
 * no backend. The root is web/ so Tailwind finds the classes the app uses.
 */
export default defineConfig({
  root: __dirname,
  plugins: [react(), tailwindcss()],
  server: { port: 5175, strictPort: true },
});
