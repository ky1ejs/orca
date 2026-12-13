import { configDefaults, defineConfig } from 'vitest/config';

// Tests that render the app in jsdom against a real backend over the network.
const REAL_BACKEND_TESTS = ['src/**/*.smoke.test.tsx'];

// Provide build-time constants that electron.vite.config.ts normally injects.
// Vitest doesn't read electron-vite configs, so these must be defined here.
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify('0.0.0-test'),
    __GIT_HASH__: JSON.stringify('test'),
    __BACKEND_URL__: JSON.stringify('http://localhost:4000'),
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          exclude: [...configDefaults.exclude, ...REAL_BACKEND_TESTS],
        },
      },
      {
        // The default pools copy jsdom's classes, Event among them, onto Node's
        // global object. jsdom (28+) runs its WebSocket on undici in Node's
        // realm, and undici builds each event from the global Event, so with
        // jsdom's there Node's EventTarget rejects it and the socket never
        // opens. A VM pool runs the test inside jsdom's own window instead and
        // leaves Node's globals alone, so the app's GraphQL subscriptions connect.
        extends: true,
        test: {
          name: 'real-backend',
          include: REAL_BACKEND_TESTS,
          pool: 'vmForks',
        },
      },
    ],
  },
});
