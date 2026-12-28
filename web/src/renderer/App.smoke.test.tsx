// @vitest-environment jsdom
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { render, screen, waitFor, within, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_PORT = 4445;
const TEST_JWT_SECRET = 'smoke-test-jwt-secret';
const TEST_INVITE_CODE = 'smoke-test-invite';
const servers: ChildProcess[] = [];
const backendDir = resolve(__dirname, '../../../backend');
const bunPath = execFileSync('/bin/sh', ['-c', 'which bun']).toString().trim();
let authToken: string;
// Everything the backend writes to stdout, so the test can check its logs.
let serverOutput = '';

function startBackend(port: number) {
  return new Promise<number>((resolve, reject) => {
    const server = spawn(bunPath, ['run', 'src/index.ts'], {
      cwd: backendDir,
      env: {
        ...process.env,
        PORT: String(port),
        JWT_SECRET: TEST_JWT_SECRET,
        INVITE_CODE: TEST_INVITE_CODE,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    servers.push(server);
    let stdout = '';
    let stderr = '';
    const deadline = setTimeout(() => reject(new Error('Server startup timeout')), 10000);
    server.stdout!.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      if (port === TEST_PORT) serverOutput += chunk.toString();
      const listening = stdout.match(/Orca server running at http:\/\/0\.0\.0\.0:(\d+)\/graphql/);
      if (listening) {
        clearTimeout(deadline);
        resolve(Number(listening[1]));
      }
    });
    server.stderr!.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    server.once('error', (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    server.once('exit', (code) => {
      clearTimeout(deadline);
      reject(new Error(`Server exited with code ${code}: ${stderr}`));
    });
  });
}

// Mock window.orca (normally provided by Electron preload)
const mockOrca = {
  platform: 'darwin',
  db: {
    getSessions: vi.fn().mockResolvedValue([]),
    getSessionsByTask: vi.fn().mockResolvedValue([]),
    getSession: vi.fn().mockResolvedValue(undefined),
    createSession: vi.fn().mockResolvedValue({}),
    updateSession: vi.fn().mockResolvedValue(undefined),
    deleteSession: vi.fn().mockResolvedValue(undefined),
  },
  auth: {
    storeToken: vi.fn().mockResolvedValue(undefined),
    readToken: vi.fn(),
    clearToken: vi.fn().mockResolvedValue(undefined),
  },
  pty: {
    spawn: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    replay: vi.fn(),
    snapshot: vi.fn(),
    ack: vi.fn(),
    onData: vi.fn().mockReturnValue(() => {}),
    onExit: vi.fn().mockReturnValue(() => {}),
  },
  settings: {
    get: vi.fn().mockResolvedValue(undefined),
    set: vi.fn().mockResolvedValue(undefined),
    getAll: vi.fn().mockResolvedValue({}),
  },
  fonts: {
    list: vi.fn().mockResolvedValue([]),
  },
  projectDir: {
    get: vi.fn().mockResolvedValue(undefined),
    set: vi.fn().mockResolvedValue({ project_id: '', directory: '' }),
    delete: vi.fn().mockResolvedValue(undefined),
  },
  worktree: {
    get: vi.fn().mockResolvedValue(null),
    remove: vi.fn().mockResolvedValue({ ok: true }),
    safety: vi.fn().mockResolvedValue(null),
    list: vi.fn().mockResolvedValue([]),
  },
  perf: {
    log: vi.fn(),
  },
  daemon: {
    getStatus: vi.fn().mockResolvedValue({
      version: '0.0.0',
      protocolVersion: 1,
      uptime: 0,
      activeSessions: 0,
      connectedClients: 0,
    }),
  },
  agent: {
    launch: vi.fn().mockResolvedValue({ success: true }),
    stop: vi.fn().mockResolvedValue(undefined),
    restart: vi.fn().mockResolvedValue({ success: true }),
    status: vi.fn().mockResolvedValue(null),
  },
  bootstrap: {
    status: vi.fn().mockResolvedValue({ status: 'pending' }),
  },
  lifecycle: {
    onSessionsDied: vi.fn().mockReturnValue(() => {}),
    onInterruptedSessions: vi.fn().mockReturnValue(() => {}),
    onSessionStatusChanged: vi.fn().mockReturnValue(() => {}),
    onSessionActivityChanged: vi.fn().mockReturnValue(() => {}),
    onBootstrapOutput: vi.fn().mockReturnValue(() => {}),
    onBootstrapCompleted: vi.fn().mockReturnValue(() => {}),
    onBootstrapFailed: vi.fn().mockReturnValue(() => {}),
    onDaemonReconnected: vi.fn().mockReturnValue(() => {}),
    onDaemonDisconnected: vi.fn().mockReturnValue(() => {}),
    onProtocolUpdateRequired: vi.fn().mockReturnValue(() => {}),
    forceRestartDaemon: vi.fn().mockResolvedValue(undefined),
  },
  shell: {
    openPath: vi.fn().mockResolvedValue(undefined),
    hasVscode: vi.fn().mockResolvedValue(false),
    openInVscode: vi.fn().mockResolvedValue(undefined),
  },
  github: {
    onInstallationCallback: vi.fn().mockReturnValue(() => {}),
  },
  taskLinks: {
    takePending: vi.fn().mockResolvedValue(null),
    onPending: vi.fn().mockReturnValue(() => {}),
  },
  updates: {
    onUpdateReady: vi.fn().mockReturnValue(() => {}),
    onUpdateError: vi.fn().mockReturnValue(() => {}),
    install: vi.fn().mockResolvedValue(undefined),
  },
};

// Set on the jsdom window object directly
(window as unknown as Record<string, unknown>).orca = mockOrca;

// Point the GraphQL client at our test server
vi.stubEnv('VITE_BACKEND_URL', `http://127.0.0.1:${TEST_PORT}`);

describe('App smoke test', () => {
  beforeAll(async () => {
    const serverEnv = {
      ...process.env,
      PORT: String(TEST_PORT),
      JWT_SECRET: TEST_JWT_SECRET,
      INVITE_CODE: TEST_INVITE_CODE,
    };

    // Seed a test user
    const seedProcess = spawn(
      bunPath,
      [
        'run',
        'src/scripts/seed.ts',
        '--email',
        'smoke@orca.local',
        '--name',
        'Smoke',
        '--password',
        'smoke-password',
      ],
      {
        cwd: backendDir,
        env: serverEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    await new Promise<void>((resolve, reject) => {
      seedProcess.on('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Seed failed with code ${code}`));
      });
      seedProcess.on('error', reject);
    });

    await startBackend(TEST_PORT);

    // Login to get a JWT
    const res = await fetch(`http://127.0.0.1:${TEST_PORT}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `mutation Login($email: String!, $password: String!) {
          login(email: $email, password: $password) { token }
        }`,
        operationName: 'Login',
        variables: { email: 'smoke@orca.local', password: 'smoke-password' },
      }),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if ((json as { errors?: unknown[] }).errors) {
      throw new Error(`Login failed: ${JSON.stringify(json)}`);
    }
    const loginData = json as { data: { login: { token: string } } };
    authToken = loginData.data.login.token;
    mockOrca.auth.readToken.mockResolvedValue(authToken);
  }, 30000);

  afterAll(() => {
    cleanup();
    for (const server of servers) server.kill();
  });

  it('renders the app with Projects view against a real backend', async () => {
    // Dynamic import after env/mocks are set up
    const { default: App } = await import('./App.js');

    render(<App />);

    // Should eventually render the onboarding flow (fresh backend has no projects)
    await waitFor(
      () => {
        expect(screen.getByTestId('onboarding-flow')).toBeInTheDocument();
      },
      { timeout: 10000 },
    );

    // Should show the welcome step of onboarding
    expect(screen.getByText('Welcome to Orca')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-get-started')).toBeInTheDocument();

    // The subscription WebSocket opened and the backend accepted its token.
    // Onboarding renders over HTTP alone, so without this a socket that
    // fails quietly would still pass.
    await waitFor(
      () => {
        expect(serverOutput).toMatch(/ws:connect userId=\S+/);
      },
      { timeout: 10000 },
    );
  }, 30000);

  it('updates decisions from another workspace and catches up after subscription registration', async () => {
    // The app keeps its socket on the first server while all writes go to this one.
    const writerPort = await startBackend(0);
    async function api<T>(
      query: string,
      variables: Record<string, unknown>,
      token?: string,
    ): Promise<T> {
      const response = await fetch(`http://127.0.0.1:${writerPort}/graphql`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify({ query, variables }),
      });
      const result = (await response.json()) as { data: T; errors?: unknown };
      if (result.errors) throw new Error(JSON.stringify(result.errors));
      return result.data;
    }

    type Session = {
      token: string;
      user: { id: string };
      workspaces: { id: string; slug: string }[];
    };
    async function register(name: string) {
      const email = `${name}-${randomUUID()}@orca.local`;
      const { register: session } = await api<{ register: Session }>(
        'mutation ($input: RegisterInput!) { register(input: $input) { token user { id } workspaces { id slug } } }',
        { input: { email, name, password: 'smoke-password', inviteCode: TEST_INVITE_CODE } },
      );
      return { ...session, email };
    }

    const viewer = await register('viewer');
    const writer = await register('writer');
    const active = viewer.workspaces[0];
    const remote = writer.workspaces[0];
    const { addMember } = await api<{ addMember: { invitation: { id: string } } }>(
      'mutation ($input: AddMemberInput!) { addMember(input: $input) { ... on InvitationCreated { invitation { id } } } }',
      { input: { workspaceId: remote.id, email: viewer.email } },
      writer.token,
    );
    await api(
      'mutation ($id: ID!) { acceptInvitation(id: $id) { id } }',
      { id: addMember.invitation.id },
      viewer.token,
    );
    await api(
      'mutation ($input: CreateProjectInput!) { createProject(input: $input) { id } }',
      { input: { name: 'Active workspace project', workspaceId: active.id } },
      viewer.token,
    );

    const RealWebSocket = WebSocket;
    let disconnect: (() => void) | undefined;
    let readinessCount = 0;
    let holdSubscription = true;
    let sendSubscription: (() => void) | undefined;
    vi.stubGlobal(
      'WebSocket',
      class extends RealWebSocket {
        private decisionOperation?: string;

        constructor(url: string, protocol: string) {
          super(url, protocol);
          disconnect = () => this.close(4205, 'Test reconnect');
          this.addEventListener('message', ({ data }) => {
            const message = JSON.parse(String(data));
            if (
              message.type === 'next' &&
              message.id === this.decisionOperation &&
              message.payload.data?.myDecisionChanged?.decision === null
            ) {
              readinessCount += 1;
            }
          });
        }

        override send(data: Parameters<WebSocket['send']>[0]) {
          const message = JSON.parse(String(data));
          if (message.type === 'subscribe' && /\bMyDecisionChanged\b/.test(message.payload.query)) {
            this.decisionOperation = message.id;
            if (holdSubscription) {
              sendSubscription = () => super.send(data);
              return;
            }
          }
          super.send(data);
        }
      },
    );

    const realFetch = globalThis.fetch;
    let releaseInitialResponse: (() => void) | undefined;
    let originalQuery = true;
    let failCatchUp = false;
    let failedCatchUp = false;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const body = args[1]?.body;
      const isCountQuery = typeof body === 'string' && body.includes('query HomeNeedCount');
      if (failCatchUp && isCountQuery) {
        failCatchUp = false;
        failedCatchUp = true;
        return new Response('Temporarily unavailable', { status: 503 });
      }
      const hold = originalQuery && isCountQuery;
      if (hold) originalQuery = false;
      const response = await realFetch(...args);
      if (hold) {
        const snapshot = (await response.clone().json()) as {
          data: { home: { needsYou: { totalCount: number } } };
        };
        expect(snapshot.data.home.needsYou.totalCount).toBe(0);
        await new Promise<void>((resolve) => {
          releaseInitialResponse = resolve;
        });
      }
      return response;
    });
    const { clearCachedToken } = await import('./graphql/client.js');
    clearCachedToken();
    mockOrca.auth.readToken.mockResolvedValue(viewer.token);
    window.history.replaceState(null, '', `#/${active.slug}/decisions`);
    const { default: App } = await import('./App.js');
    const app = render(<App />);
    try {
      const homeNav = () =>
        within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('button', {
          name: 'Home',
        });
      const expectHomeCount = (count: number) =>
        expect(homeNav()).toHaveAccessibleDescription(`${count} need you across all workspaces`);
      const waiting = () => within(screen.getByTestId('decisions-waiting-on-you'));
      async function create(question: string) {
        const { createDecision } = await api<{ createDecision: { id: string } }>(
          'mutation ($input: CreateDecisionInput!) { createDecision(input: $input) { id } }',
          { input: { workspaceId: remote.id, question, deciderId: viewer.user.id } },
          writer.token,
        );
        return createDecision.id;
      }

      // The first HTTP read has finished on the server but the client has no
      // cached list yet. Commit through a different backend before registration.
      await waitFor(
        () => {
          expect(releaseInitialResponse).toBeDefined();
          expect(sendSubscription).toBeDefined();
        },
        { timeout: 5000 },
      );
      const startup = 'Decision during startup';
      const startupId = await create(startup);
      holdSubscription = false;
      sendSubscription!();
      await waitFor(() => expect(readinessCount).toBe(1));
      releaseInitialResponse!();
      await waiting().findByText(startup, undefined, { timeout: 5000 });
      expect(waiting().getByText(startup)).toBeInTheDocument();
      await waitFor(() => expectHomeCount(1), {
        timeout: 5000,
      });
      await api(
        'mutation ($id: ID!) { cancelDecision(id: $id) { id } }',
        { id: startupId },
        writer.token,
      );
      await waitFor(() => expectHomeCount(0), {
        timeout: 5000,
      });

      for (const [action, mutation, token] of [
        ['answer', 'answerDecision(id: $id, input: { answer: "yes" })', viewer.token],
        ['cancel', 'cancelDecision(id: $id)', writer.token],
        [
          'handoff',
          `updateDecision(id: $id, input: { deciderId: "${writer.user.id}" })`,
          writer.token,
        ],
      ]) {
        const question = `Remote decision to ${action}`;
        const id = await create(question);
        await waiting().findByText(question, undefined, { timeout: 5000 });
        expect(waiting().getByText(question)).toBeInTheDocument();
        await waitFor(() => expectHomeCount(1), {
          timeout: 5000,
        });
        await api(`mutation ($id: ID!) { ${mutation} { id } }`, { id }, token);
        await waitFor(
          () => {
            expect(waiting().queryByText(question)).not.toBeInTheDocument();
            expectHomeCount(0);
          },
          { timeout: 5000 },
        );
      }

      // The client sends Subscribe only after ConnectionAck. Hold that frame so
      // the decision commits before the server can register the replacement.
      holdSubscription = true;
      sendSubscription = undefined;
      disconnect!();
      await waitFor(() => expect(sendSubscription).toBeDefined(), { timeout: 5000 });
      const missed = 'Decision during reconnect';
      await create(missed);
      expect(waiting().queryByText(missed)).not.toBeInTheDocument();
      expectHomeCount(0);
      holdSubscription = false;
      failCatchUp = true;
      sendSubscription!();
      await waiting().findByText(missed, undefined, { timeout: 5000 });
      expect(waiting().getByText(missed)).toBeInTheDocument();
      await waitFor(() => expectHomeCount(1), {
        timeout: 5000,
      });
      expect(failedCatchUp).toBe(true);
      expect(window.location.hash).toBe(`#/${active.slug}/decisions`);

      await api(
        'mutation ($workspaceId: ID!, $userId: ID!) { removeMember(workspaceId: $workspaceId, userId: $userId) }',
        { workspaceId: remote.id, userId: viewer.user.id },
        writer.token,
      );
      await waitFor(
        () => {
          expect(waiting().queryByText(missed)).not.toBeInTheDocument();
          expectHomeCount(0);
        },
        { timeout: 5000 },
      );
    } finally {
      app.unmount();
      releaseInitialResponse?.();
      vi.unstubAllGlobals();
    }
  }, 30000);
});
