import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { backendUrl, buildCsp, buildDefines, cspInjectPlugin } from './build-config';

export default defineConfig({
  main: {
    define: buildDefines,
  },
  preload: {
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].js',
        },
      },
    },
  },
  renderer: {
    plugins: [
      react(),
      tailwindcss(),
      cspInjectPlugin(buildCsp(backendUrl, { allowLocalhost: true })),
    ],
    define: buildDefines,
  },
});
