import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PHONE_BACKEND_ORIGIN } from '../origin.js';

/**
 * Answers the web app's backend calls from recorded responses, so the phone
 * checks need no backend. The responses are recorded from a real backend
 * holding the data that `seed.ts` creates (see web/AGENTS.md, "Phone checks").
 *
 * With ORCA_E2E_RECORD_BACKEND set to a backend's origin, the calls go to that
 * backend instead, signed in with ORCA_E2E_RECORD_TOKEN, and `saveRecording`
 * writes what it answered.
 */

/** GraphQL responses, by operation name and variables (see `fixtureKey`). */
type Fixtures = Map<string, unknown>;

const FIXTURES_PATH = new URL('./graphql-fixtures.json', import.meta.url);
const recordBackend = process.env.ORCA_E2E_RECORD_BACKEND;
const recorded: Fixtures = new Map();

/** The fake backend accepts any token; only a recording needs a real one. */
const sessionToken = recordBackend ? process.env.ORCA_E2E_RECORD_TOKEN : 'phone-check-token';

let fixtures: Fixtures | undefined;

/** Read once and shared by every test; the tests only read it. */
function loadFixtures(): Fixtures {
  fixtures ??= new Map(Object.entries(JSON.parse(readFileSync(FIXTURES_PATH, 'utf8')) as object));
  return fixtures;
}

/** Object keys sorted, so the same variables always make the same key. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function fixtureKey(body: { operationName?: string; variables?: unknown }): string {
  return `${body.operationName ?? 'anonymous'} ${stableJson(body.variables ?? {})}`;
}

/**
 * Signs the page in and routes its backend calls. Returns the operations the
 * recording had no answer for, which a test should expect to be empty. `edit`
 * changes a recorded answer for one test; it gets a copy and returns it.
 */
export async function useFakeBackend(
  page: Page,
  edit?: (operationName: string, answer: unknown) => unknown,
): Promise<string[]> {
  if (!sessionToken) throw new Error('Set ORCA_E2E_RECORD_TOKEN to the token seed.ts printed.');
  const answers = recordBackend ? new Map() : loadFixtures();
  const missing: string[] = [];

  await page.addInitScript((t) => localStorage.setItem('orca.authToken', t), sessionToken);

  await page.route(`${PHONE_BACKEND_ORIGIN}/health`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }),
  );

  await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, async (route) => {
    const request = route.request();
    // The app sends every operation as POST. Fail a GET here so a client
    // change shows up as a missing fixture, not as a timeout.
    if (request.method() === 'GET') {
      missing.push(`GET ${request.url()}`);
      return route.fulfill({ status: 405, json: { errors: [{ message: 'GraphQL over GET' }] } });
    }
    if (request.method() !== 'POST') return route.fallback();
    const key = fixtureKey(request.postDataJSON());

    if (recordBackend) {
      const response = await route.fetch({ url: `${recordBackend}/graphql` });
      const json: unknown = await response.json();
      recorded.set(key, json);
      return route.fulfill({ response, json });
    }

    if (!answers.has(key)) {
      missing.push(key);
      return route.fulfill({ status: 500, json: { errors: [{ message: `No fixture: ${key}` }] } });
    }
    const answer = answers.get(key);
    const operationName = (request.postDataJSON() as { operationName?: string }).operationName;
    return route.fulfill({
      json: edit ? edit(operationName ?? '', structuredClone(answer)) : answer,
    });
  });

  // Subscriptions connect and then stay quiet.
  await page.routeWebSocket(`${PHONE_BACKEND_ORIGIN.replace(/^http/, 'ws')}/graphql`, (ws) => {
    ws.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      if (type === 'connection_init') ws.send(JSON.stringify({ type: 'connection_ack' }));
      if (type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
    });
  });

  return missing;
}

/** Writes the responses recorded from ORCA_E2E_RECORD_BACKEND. */
export function saveRecording() {
  if (!recordBackend) return;
  const sorted = Object.fromEntries([...recorded].sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(FIXTURES_PATH, `${JSON.stringify(sorted, null, 2)}\n`);
}
