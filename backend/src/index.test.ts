import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { createPrismaClient } from './db/create-prisma-client.js';
import { chromium, type Browser } from 'playwright-core';
import { resolve, dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { attachmentStorageKey, createFilesystemStorage } from './attachments/storage.js';
import { signAccessToken } from './oauth/tokens.js';
import { requestFingerprint } from './api/v1/task-input.js';
import { sendDueNotificationEmails } from './notifications/notification-email.js';
import { setMailer, type EmailMessage } from './notifications/mailer.js';
import { decisionResolvers } from './schema/decision.js';
import { markPullRequestsChanged } from './schema/pull-requests-changed.js';
import { createLoaders } from './loaders.js';
import { pubsub } from './pubsub.js';
import { signPayload } from './outgoing-webhooks/signing.js';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  UnauthorizedError,
  type OAuthClientProvider,
} from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_PORT = 4444;
const TEST_JWT_SECRET = 'test-jwt-secret-for-integration-tests';
const TEST_WEBHOOK_SIGNING_KEY = 'test-webhook-signing-key-0123456789abcdef';
let serverProcess: ChildProcess;
let authToken: string;
let workspaceId: string;
let workspaceSlug: string;
const attachmentStorageDir = mkdtempSync(join(tmpdir(), 'orca-test-attachments-'));

async function gql(
  query: string,
  token?: string,
  options?: { operationName?: string; variables?: Record<string, unknown> },
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`http://127.0.0.1:${TEST_PORT}/graphql`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query,
      operationName: options?.operationName,
      variables: options?.variables,
    }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('server integration', () => {
  beforeAll(async () => {
    const backendDir = resolve(__dirname, '..');

    // Seed two test users: the second checks cross-workspace isolation
    for (const [email, name] of [
      ['test@orca.local', 'Test User'],
      ['other@orca.local', 'Other User'],
    ]) {
      const seedProcess = spawn(
        'bun',
        [
          'run',
          'src/scripts/seed.ts',
          '--email',
          email,
          '--name',
          name,
          '--password',
          'test-password',
        ],
        {
          cwd: backendDir,
          env: { ...process.env, JWT_SECRET: TEST_JWT_SECRET },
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
    }

    // Start the server
    await new Promise<void>((resolve, reject) => {
      serverProcess = spawn('bun', ['run', 'src/index.ts'], {
        cwd: backendDir,
        env: {
          ...process.env,
          PORT: String(TEST_PORT),
          PUBLIC_URL: `http://127.0.0.1:${TEST_PORT}`,
          ATTACHMENT_LINK_ORIGIN: `http://localhost:${TEST_PORT}`,
          JWT_SECRET: TEST_JWT_SECRET,
          ATTACHMENT_STORAGE_DIR: attachmentStorageDir,
          WEBHOOK_SIGNING_KEY: TEST_WEBHOOK_SIGNING_KEY,
          // The test receiver listens on localhost over http.
          WEBHOOK_ALLOW_PRIVATE_URLS: 'true',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let output = '';
      serverProcess.stdout!.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        if (output.includes('Orca server running')) {
          resolve();
        }
      });

      let stderr = '';
      serverProcess.stderr!.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      serverProcess.on('error', reject);
      serverProcess.on('exit', (code) => {
        reject(new Error(`Server exited with code ${code}: ${stderr}`));
      });

      setTimeout(() => reject(new Error('Server startup timeout')), 10000);
    });

    // Login to get a JWT and workspaces
    const loginRes = await gql(
      `mutation Login($email: String!, $password: String!) {
        login(email: $email, password: $password) {
          token
          user { id name }
          workspaces { id slug }
        }
      }`,
      undefined,
      {
        operationName: 'Login',
        variables: { email: 'test@orca.local', password: 'test-password' },
      },
    );
    if (loginRes.body.errors) {
      throw new Error(`Login failed: ${JSON.stringify(loginRes.body.errors)}`);
    }
    const loginData = loginRes.body.data as {
      login: {
        token: string;
        workspaces: Array<{ id: string; slug: string }>;
      };
    };
    authToken = loginData.login.token;
    workspaceId = loginData.login.workspaces[0].id;
    workspaceSlug = loginData.login.workspaces[0].slug;
  }, 30000);

  afterAll(() => {
    serverProcess?.kill();
    rmSync(attachmentStorageDir, { recursive: true, force: true });
  });

  it('health check returns 200', async () => {
    const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('serves the page a PR task link opens, without signing in', async () => {
    const res = await fetch(`http://127.0.0.1:${TEST_PORT}/tasks/ORCA-1`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('orca://task/ORCA-1');

    const notFound = await fetch(`http://127.0.0.1:${TEST_PORT}/tasks/not-a-task`);
    expect(notFound.status).toBe(404);
  });

  it('rejects requests without auth token', async () => {
    const { body } = await gql('{ workspaces { id } }');
    const errors = body.errors as Array<{ message: string }>;
    expect(errors).toBeDefined();
    expect(errors[0].message).toContain('Missing or invalid authentication');
  });

  it('rejects requests with invalid auth token', async () => {
    const { body } = await gql('{ workspaces { id } }', 'invalid-token');
    const errors = body.errors as Array<{ message: string }>;
    expect(errors).toBeDefined();
    expect(errors[0].message).toContain('Missing or invalid authentication');
  });

  it('calls a registered webhook with signed requests when a task changes or gets a comment', async () => {
    type Received = { headers: Record<string, string>; body: string };
    const received: Received[] = [];
    const receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        received.push({ headers: req.headers as Record<string, string>, body });
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((done) => receiver.listen(0, '127.0.0.1', done));
    const port = (receiver.address() as { port: number }).port;
    const waitFor = async (type: string) => {
      for (let i = 0; i < 100; i++) {
        const hit = received.find((r) => JSON.parse(r.body).type === type);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`No ${type} request arrived`);
    };
    const webhookFields = 'id url events signingSecret';
    let webhookId = '';
    try {
      const created = await gql(
        `mutation C($input: CreateWebhookInput!) { createWebhook(input: $input) { ${webhookFields} } }`,
        authToken,
        {
          operationName: 'C',
          variables: {
            input: {
              workspaceId,
              url: `http://127.0.0.1:${port}/hook`,
              events: ['TASK_CHANGED', 'COMMENT_ADDED'],
              description: 'integration test',
            },
          },
        },
      );
      expect(created.body.errors).toBeUndefined();
      const webhook = (
        created.body.data as { createWebhook: { id: string; signingSecret: string } }
      ).createWebhook;
      webhookId = webhook.id;
      expect(webhook.signingSecret).toMatch(/^whsec_/);

      const ping = await waitFor('webhook.ping');
      expect(JSON.parse(ping.body).data).toEqual({ webhookId, workspaceId });

      const task = await gql(
        `mutation T($input: CreateTaskInput!) { createTask(input: $input) { id displayId } }`,
        authToken,
        { operationName: 'T', variables: { input: { workspaceId, title: 'Webhook me' } } },
      );
      const { id: taskId, displayId } = (
        task.body.data as { createTask: { id: string; displayId: string } }
      ).createTask;
      const changed = await waitFor('task.changed');
      const payload = JSON.parse(changed.body);
      expect(payload.data).toMatchObject({ id: taskId, displayId, workspaceId, status: 'TODO' });
      expect(payload.data.title).toBeUndefined();
      expect(changed.headers['webhook-signature']).toBe(
        signPayload(
          webhook.signingSecret,
          changed.headers['webhook-id'],
          Number(changed.headers['webhook-timestamp']),
          changed.body,
        ),
      );

      await gql(
        `mutation A($input: AddCommentInput!) { addComment(input: $input) { id headline } }`,
        authToken,
        {
          operationName: 'A',
          variables: { input: { taskId, body: 'hello', headline: 'Webhook note' } },
        },
      );
      const comment = JSON.parse((await waitFor('comment.added')).body);
      expect(comment.data).toMatchObject({ taskId, workspaceId });
      expect(comment.data.body).toBeUndefined();
      const listed = await gql(
        `query C($id: ID!) { task(id: $id) { comments { body headline } } }`,
        authToken,
        { operationName: 'C', variables: { id: taskId } },
      );
      expect(
        (listed.body.data as { task: { comments: Array<{ headline: string }> } }).task.comments,
      ).toEqual([{ body: 'hello', headline: 'Webhook note' }]);

      // Another member can't see the webhook, and only its creator reads the secret.
      const otherLogin = await gql(
        `mutation L { login(email: "other@orca.local", password: "test-password") { token } }`,
        undefined,
        { operationName: 'L' },
      );
      const otherToken = (otherLogin.body.data as { login: { token: string } }).login.token;
      const otherView = await gql(`query W($id: ID!) { webhook(id: $id) { id } }`, otherToken, {
        operationName: 'W',
        variables: { id: webhookId },
      });
      expect((otherView.body.data as { webhook: unknown }).webhook).toBeNull();

      // The receiver answered each one, so every delivery is recorded as sent.
      const deliveries = async () => {
        const res = await gql(
          `query W($id: ID!) { webhook(id: $id) { deliveries { eventType status } } }`,
          authToken,
          { operationName: 'W', variables: { id: webhookId } },
        );
        return (
          res.body.data as { webhook: { deliveries: Array<{ eventType: string; status: string }> } }
        ).webhook.deliveries;
      };
      let recorded = await deliveries();
      for (let i = 0; i < 50 && recorded.some((d) => d.status !== 'SUCCEEDED'); i++) {
        await new Promise((r) => setTimeout(r, 100));
        recorded = await deliveries();
      }
      // The comment also sends its task's task.changed.
      expect(recorded.map((d) => d.eventType).sort()).toEqual([
        'comment.added',
        'task.changed',
        'task.changed',
        'webhook.ping',
      ]);
      expect(recorded.every((d) => d.status === 'SUCCEEDED')).toBe(true);
    } finally {
      if (webhookId) {
        await gql(`mutation D($id: ID!) { deleteWebhook(id: $id) }`, authToken, {
          operationName: 'D',
          variables: { id: webhookId },
        });
      }
      receiver.close();
    }
  }, 30_000);

  it('lists workspaces', async () => {
    const { body } = await gql('{ workspaces { id name slug } }', authToken);
    expect(body.errors).toBeUndefined();
    const data = body.data as { workspaces: Array<{ name: string; slug: string }> };
    expect(data.workspaces.length).toBeGreaterThanOrEqual(1);
  });

  it('fetches workspace by slug with projects', async () => {
    const { body } = await gql(
      `query Workspace($slug: String!) {
        workspace(slug: $slug) { id name slug projects { id name } }
      }`,
      authToken,
      { operationName: 'Workspace', variables: { slug: workspaceSlug } },
    );
    expect(body.errors).toBeUndefined();
    const data = body.data as { workspace: { name: string; slug: string } };
    expect(data.workspace.slug).toBe(workspaceSlug);
  });

  it('login returns token, user, and workspaces', async () => {
    const res = await gql(
      `mutation Login($email: String!, $password: String!) {
        login(email: $email, password: $password) {
          token
          user { id name email }
          workspaces { id slug }
        }
      }`,
      undefined,
      {
        operationName: 'Login',
        variables: { email: 'test@orca.local', password: 'test-password' },
      },
    );
    expect(res.body.errors).toBeUndefined();
    const data = res.body.data as {
      login: { token: string; user: { email: string }; workspaces: Array<{ id: string }> };
    };
    expect(data.login.token).toBeTruthy();
    expect(data.login.user.email).toBe('test@orca.local');
    expect(data.login.workspaces.length).toBeGreaterThanOrEqual(1);
  });

  it('login rejects wrong password', async () => {
    const res = await gql(
      `mutation Login($email: String!, $password: String!) {
        login(email: $email, password: $password) { token }
      }`,
      undefined,
      {
        operationName: 'Login',
        variables: { email: 'test@orca.local', password: 'wrong-password' },
      },
    );
    const errors = res.body.errors as Array<{ message: string }>;
    expect(errors).toBeDefined();
    expect(errors[0].message).toBe('Incorrect email or password.');
  });

  it('login stops checking passwords after too many failures for one account', async () => {
    const login = (password: string) =>
      gql(
        `mutation Login($email: String!, $password: String!) {
          login(email: $email, password: $password) { token }
        }`,
        undefined,
        { operationName: 'Login', variables: { email: 'locked-out@orca.local', password } },
      );
    for (let i = 0; i < 10; i++) {
      const res = await login('wrong-password');
      const errors = res.body.errors as Array<{ extensions: { code: string } }>;
      expect(errors[0].extensions.code).toBe('UNAUTHENTICATED');
    }
    const res = await login('wrong-password');
    const errors = res.body.errors as Array<{ message: string; extensions: { code: string } }>;
    expect(errors[0].extensions.code).toBe('RATE_LIMITED');
    expect(errors[0].message).toMatch(/^Too many failed sign-in attempts/);
  });

  it('me query returns current user', async () => {
    const { body } = await gql('{ me { id name email } }', authToken);
    expect(body.errors).toBeUndefined();
    const data = body.data as { me: { email: string; name: string } };
    expect(data.me.email).toBe('test@orca.local');
    expect(data.me.name).toBe('Test User');
  });

  it('creates and queries a project in a workspace', async () => {
    const createRes = await gql(
      `mutation CreateProject($input: CreateProjectInput!) {
        createProject(input: $input) { id name description workspaceId }
      }`,
      authToken,
      {
        operationName: 'CreateProject',
        variables: {
          input: { name: 'Test Project', description: 'A test', workspaceId },
        },
      },
    );
    expect(createRes.body.errors).toBeUndefined();
    const data = createRes.body.data as {
      createProject: { id: string; name: string; workspaceId: string };
    };
    expect(data.createProject.name).toBe('Test Project');
    expect(data.createProject.workspaceId).toBe(workspaceId);

    const queryRes = await gql(
      `query Project($id: ID!) { project(id: $id) { id name } }`,
      authToken,
      { operationName: 'Project', variables: { id: data.createProject.id } },
    );
    const queryData = queryRes.body.data as { project: { name: string } };
    expect(queryData.project.name).toBe('Test Project');

    // Cleanup
    await gql(`mutation DeleteProject($id: ID!) { deleteProject(id: $id) }`, authToken, {
      operationName: 'DeleteProject',
      variables: { id: data.createProject.id },
    });
  });

  it('marks a project done and reopens it through MCP, keeping it in lists', async () => {
    const call = async (name: string, args: object) => {
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      const json = (await res.json()) as { result: { content: Array<{ text: string }> } };
      return JSON.parse(json.result.content[0].text);
    };
    const { id } = await call('create_project', { workspaceId, name: 'Finished project' });

    const marked = await call('update_project', { id, done: true });
    expect(marked).toEqual({
      id,
      updatedAt: expect.any(String),
      completedAt: expect.any(String),
    });
    // Marking it done again keeps the date it was first done.
    const again = await call('update_project', { id, done: true });
    expect(again.completedAt).toBe(marked.completedAt);
    // Another edit leaves it done.
    const renamed = await call('update_project', { id, name: 'Finished', full: true });
    expect(renamed.completedAt).toBe(marked.completedAt);
    expect(await call('list_projects', { workspaceSlug })).toContainEqual(
      expect.objectContaining({ id, completedAt: marked.completedAt }),
    );

    expect((await call('update_project', { id, done: false })).completedAt).toBeNull();

    // Each real change is in the project's activity; the repeat isn't.
    const activity = await vi.waitFor(async () => {
      const { body } = await gql(
        `query { project(id: "${id}") { activity { edges { node { changes { field newValue } } } } } }`,
        authToken,
      );
      const { project } = body.data as {
        project: { activity: { edges: { node: { changes: { field: string }[] } }[] } };
      };
      const changes = project.activity.edges.flatMap(({ node }) => node.changes);
      expect(changes.filter((change) => change.field === 'done')).toHaveLength(2);
      return changes;
    });
    expect(activity).toContainEqual(expect.objectContaining({ field: 'done', newValue: 'false' }));

    await call('delete_project', { id });
  });

  it('edits ordered project checks and metadata through MCP with a guarded write', async () => {
    const client = new Client({ name: 'project-goals-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${TEST_PORT}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${authToken}` } },
      }),
    );
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).toBeFalsy();
      const content = response.content as Array<{ text: string }>;
      return JSON.parse(content[0].text);
    };

    try {
      const start = [
        { text: 'Prototype approved 🎯', met: false },
        { text: 'Pilot complete', met: false },
      ];
      const { id, updatedAt } = await call('create_project', {
        workspaceId,
        name: 'Checks and metadata',
        doneWhen: start,
        metadata: { 'loop.owner': 'agent 🎯', 'loop.round': 1 },
      }).then((project) => {
        expect(project).toMatchObject({
          doneWhen: start,
          metadata: [
            { key: 'loop.owner', value: 'agent 🎯' },
            { key: 'loop.round', value: '1' },
          ],
        });
        return project;
      });
      const feed = await call('list_changes', { workspaceId, projectIds: [id] });
      const edited = [
        { text: 'Pilot complete', met: true },
        { text: 'Final prototype approved', met: true },
        { text: 'Report published', met: true },
      ];
      expect(
        await call('update_project', {
          id,
          ifUpdatedAt: updatedAt,
          doneWhen: edited,
          metadata: { 'loop.round': null, 'loop.stage': 'review' },
        }),
      ).toMatchObject({
        doneWhen: edited,
        metadata: [
          { key: 'loop.round', value: null },
          { key: 'loop.stage', value: 'review' },
        ],
      });
      expect(await call('get_project', { id })).toMatchObject({
        completedAt: null,
        doneWhen: edited,
        metadata: [
          { key: 'loop.owner', value: 'agent 🎯' },
          { key: 'loop.stage', value: 'review' },
        ],
      });

      const update = `mutation Update($id: ID!, $input: UpdateProjectInput!) {
        updateProject(id: $id, input: $input) { id }
      }`;
      const tryUpdate = (input: Record<string, unknown>, token = authToken) =>
        gql(update, token, { variables: { id, input } });
      const stale = await tryUpdate({
        ifUpdatedAt: updatedAt,
        doneWhen: [],
        metadata: [{ key: 'loop.owner', value: null }],
      });
      expect(errorCode(stale.body)).toBe('CONFLICT');
      const blank = await tryUpdate({ doneWhen: [{ text: '  ', met: false }] });
      expect(errorCode(blank.body)).toBe('BAD_USER_INPUT');
      const create = `mutation Create($input: CreateProjectInput!) {
        createProject(input: $input) { id }
      }`;
      for (const invalidText of ['\0', '\uD800', '\uDC00']) {
        for (const input of [
          { doneWhen: [{ text: `Pilot ${invalidText}`, met: false }] },
          { metadata: [{ key: 'loop.stage', value: `review ${invalidText}` }] },
        ]) {
          expect(errorCode((await tryUpdate(input)).body)).toBe('BAD_USER_INPUT');
          const invalid = await gql(create, authToken, {
            variables: { input: { workspaceId, name: 'Invalid JSON text', ...input } },
          });
          expect(errorCode(invalid.body)).toBe('BAD_USER_INPUT');
        }
      }
      const overLimit = await tryUpdate({
        doneWhen: [],
        metadata: Array.from({ length: 49 }, (_, i) => ({ key: `key-${i}`, value: 'test' })),
      });
      expect(errorCode(overLimit.body)).toBe('BAD_USER_INPUT');
      const other = await loginAs('other@orca.local');
      expect(errorCode((await tryUpdate({ doneWhen: [] }, other)).body)).toBe('NOT_FOUND');
      expect(
        errorCode(
          (
            await gql(
              `query Project($id: ID!) {
        project(id: $id) { doneWhen { text } metadata { key } }
      }`,
              other,
              { variables: { id } },
            )
          ).body,
        ),
      ).toBe('NOT_FOUND');
      expect(await call('get_project', { id })).toMatchObject({ doneWhen: edited });

      const changes = await call('list_changes', {
        workspaceId,
        projectIds: [id],
        after: feed.cursor,
      });
      expect(changes.events).toEqual([
        expect.objectContaining({ event: 'PROJECT_CHANGED', projectId: id }),
      ]);
      const auditQuery = `query Project($id: ID!) {
        project(id: $id) { activity { edges { node { changes { field oldValue newValue } } } } }
      }`;
      const { body } = await gql(auditQuery, authToken, { variables: { id } });
      expect(body).toMatchObject({
        data: {
          project: {
            activity: {
              edges: expect.arrayContaining([
                expect.objectContaining({
                  node: {
                    changes: expect.arrayContaining([
                      {
                        field: 'doneWhen',
                        oldValue: JSON.stringify(start),
                        newValue: JSON.stringify(edited),
                      },
                    ]),
                  },
                }),
              ]),
            },
          },
        },
      });

      await Promise.all([
        call('update_project', { id, metadata: { one: 1 } }),
        call('update_project', { id, metadata: { two: 2 } }),
      ]);
      const full = await call('update_project', { id, doneWhen: [], full: true });
      expect(full).toMatchObject({
        completedAt: null,
        doneWhen: [],
        metadata: expect.arrayContaining([
          { key: 'one', value: '1' },
          { key: 'two', value: '2' },
        ]),
      });
      const empty = await call('create_project', { workspaceId, name: 'Task list' });
      expect(empty).toMatchObject({ doneWhen: [], metadata: [] });
      await call('delete_project', { id: empty.id });
      await call('delete_project', { id });
    } finally {
      await client.close();
    }
  });

  it('preserves legacy project text edits when recording activity', async () => {
    const { body: created } = await gql(
      `mutation Create($input: CreateProjectInput!) { createProject(input: $input) { id } }`,
      authToken,
      { variables: { input: { name: 'Legacy project text', workspaceId } } },
    );
    expect(created.errors).toBeUndefined();
    const { id } = (created.data as { createProject: { id: string } }).createProject;
    const update = (input: Record<string, string>) =>
      gql(
        `mutation Update($id: ID!, $input: UpdateProjectInput!) {
          updateProject(id: $id, input: $input) { description }
        }`,
        authToken,
        { variables: { id, input } },
      );
    const { body: replaced } = await update({ description: 'First line \uD800' });
    expect(replaced).toMatchObject({ data: { updateProject: { description: 'First line �' } } });
    const { body: appended } = await update({ descriptionAppend: 'Second line \uDC00' });
    expect(appended).toMatchObject({
      data: { updateProject: { description: 'First line �\nSecond line �' } },
    });

    const { body: activity } = await gql(
      `query Project($id: ID!) {
        project(id: $id) { activity { edges { node { changes { field oldValue newValue } } } } }
      }`,
      authToken,
      { variables: { id } },
    );
    const project = (
      activity.data as {
        project: { activity: { edges: Array<{ node: { changes: unknown[] } }> } };
      }
    ).project;
    expect(project.activity.edges.flatMap(({ node }) => node.changes)).toEqual(
      expect.arrayContaining([
        { field: 'description', oldValue: null, newValue: 'First line �' },
        { field: 'descriptionAppended', oldValue: null, newValue: 'Second line �' },
      ]),
    );
    await gql(`mutation Archive($id: ID!) { archiveProject(id: $id) { id } }`, authToken, {
      variables: { id },
    });
  });

  it('creates and deletes a workspace', async () => {
    const createRes = await gql(
      `mutation CreateWorkspace($input: CreateWorkspaceInput!) {
        createWorkspace(input: $input) { id name slug }
      }`,
      authToken,
      {
        operationName: 'CreateWorkspace',
        variables: { input: { name: 'Test WS', slug: 'test-ws' } },
      },
    );
    expect(createRes.body.errors).toBeUndefined();
    const data = createRes.body.data as {
      createWorkspace: { id: string; name: string; slug: string };
    };
    expect(data.createWorkspace.slug).toBe('test-ws');

    // Delete
    const deleteRes = await gql(
      `mutation DeleteWorkspace($id: ID!) { deleteWorkspace(id: $id) }`,
      authToken,
      { operationName: 'DeleteWorkspace', variables: { id: data.createWorkspace.id } },
    );
    expect(deleteRes.body.errors).toBeUndefined();
  });

  const apiKeysQuery = `query Keys($workspaceId: ID!) {
    apiKeys(workspaceId: $workspaceId) { id revokedAt }
  }`;

  const errorCode = (body: { errors?: unknown }) =>
    (body.errors as Array<{ extensions?: { code?: string } }> | undefined)?.[0]?.extensions?.code;

  const loginAs = async (email: string) => {
    const res = await gql(
      `mutation Login($email: String!) { login(email: $email, password: "test-password") { token } }`,
      undefined,
      { operationName: 'Login', variables: { email } },
    );
    return (res.body.data as { login: { token: string } }).login.token;
  };

  const revokedAtAsOwner = async (wsId: string, keyId: string) => {
    const res = await gql(apiKeysQuery, authToken, {
      operationName: 'Keys',
      variables: { workspaceId: wsId },
    });
    const keys = (res.body.data as { apiKeys: Array<{ id: string; revokedAt: string | null }> })
      .apiKeys;
    return keys.find((k) => k.id === keyId)?.revokedAt;
  };

  it('lets an owner create, list and revoke API keys, which JWT paths refuse', async () => {
    const createRes = await gql(
      `mutation Create($input: CreateApiKeyInput!) {
        createApiKey(input: $input) { key apiKey { id name displayHint scopes revokedAt createdBy { id } } }
      }`,
      authToken,
      {
        operationName: 'Create',
        variables: { input: { workspaceId, name: 'cut-api', scopes: ['TASKS_CREATE'] } },
      },
    );
    expect(createRes.body.errors).toBeUndefined();
    const created = (
      createRes.body.data as {
        createApiKey: {
          key: string;
          apiKey: { id: string; name: string; displayHint: string; revokedAt: string | null };
        };
      }
    ).createApiKey;
    expect(created.key).toMatch(/^orca_/);
    expect(created.apiKey).toMatchObject({ name: 'cut-api', displayHint: created.key.slice(-4) });

    const listRes = await gql(apiKeysQuery, authToken, {
      operationName: 'Keys',
      variables: { workspaceId },
    });
    const keys = (listRes.body.data as { apiKeys: Array<{ id: string }> }).apiKeys;
    expect(keys.map((k) => k.id)).toContain(created.apiKey.id);
    expect(JSON.stringify(listRes.body)).not.toContain(created.key);

    // The key never authenticates as a user on GraphQL, MCP or the WebSocket.
    const graphqlRes = await gql('{ workspaces { id } }', created.key);
    expect((graphqlRes.body.errors as Array<{ message: string }>)[0].message).toContain(
      'Missing or invalid authentication',
    );
    const mcpRes = await fetch(`http://127.0.0.1:${TEST_PORT}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${created.key}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(mcpRes.status).toBe(401);
    const wsResult = await new Promise<string>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/graphql`, 'graphql-transport-ws');
      ws.onopen = () =>
        ws.send(JSON.stringify({ type: 'connection_init', payload: { token: created.key } }));
      ws.onmessage = (event) => {
        resolve(JSON.parse(String(event.data)).type);
        ws.close();
      };
      ws.onclose = (event) => resolve(`closed:${event.code}`);
    });
    // 4403 is what graphql-ws sends when onConnect refuses the connection;
    // any other close (wrong path, crash) would be a different code.
    expect(wsResult).toBe('closed:4403');

    // Someone outside the workspace can neither list nor revoke the key.
    const otherToken = await loginAs('other@orca.local');
    const otherList = await gql(apiKeysQuery, otherToken, {
      operationName: 'Keys',
      variables: { workspaceId },
    });
    expect(errorCode(otherList.body)).toBe('NOT_FOUND');
    const revokeQuery = `mutation Revoke($id: ID!) { revokeApiKey(id: $id) { id revokedAt } }`;
    const otherRevoke = await gql(revokeQuery, otherToken, {
      operationName: 'Revoke',
      variables: { id: created.apiKey.id },
    });
    expect(errorCode(otherRevoke.body)).toBe('NOT_FOUND');
    expect(await revokedAtAsOwner(workspaceId, created.apiKey.id)).toBeNull();

    const revokeRes = await gql(revokeQuery, authToken, {
      operationName: 'Revoke',
      variables: { id: created.apiKey.id },
    });
    expect(revokeRes.body.errors).toBeUndefined();
    expect(
      (revokeRes.body.data as { revokeApiKey: { revokedAt: string | null } }).revokeApiKey
        .revokedAt,
    ).not.toBeNull();
  });

  it('refuses API key management to a workspace member who is not an owner', async () => {
    // A separate workspace, so adding a member doesn't change the shared one.
    const wsRes = await gql(
      `mutation CreateWorkspace($input: CreateWorkspaceInput!) {
        createWorkspace(input: $input) { id }
      }`,
      authToken,
      {
        operationName: 'CreateWorkspace',
        variables: { input: { name: 'Key Members', slug: 'key-members' } },
      },
    );
    const memberWorkspaceId = (wsRes.body.data as { createWorkspace: { id: string } })
      .createWorkspace.id;

    try {
      const addRes = await gql(
        `mutation Add($input: AddMemberInput!) {
          addMember(input: $input) {
            ... on MemberAdded { member { id } }
            ... on InvitationCreated { invitation { id } }
          }
        }`,
        authToken,
        {
          operationName: 'Add',
          variables: {
            input: { workspaceId: memberWorkspaceId, email: 'other@orca.local', role: 'MEMBER' },
          },
        },
      );
      expect(addRes.body.errors).toBeUndefined();
      const memberToken = await loginAs('other@orca.local');
      const invitationId = (addRes.body.data as { addMember: { invitation?: { id: string } } })
        .addMember.invitation?.id;
      if (invitationId) {
        const accept = await gql(
          `mutation Accept($id: ID!) { acceptInvitation(id: $id) { id } }`,
          memberToken,
          { operationName: 'Accept', variables: { id: invitationId } },
        );
        expect(accept.body.errors).toBeUndefined();
      }

      const createQuery = `mutation Create($input: CreateApiKeyInput!) {
        createApiKey(input: $input) { apiKey { id } }
      }`;
      const ownerCreate = await gql(createQuery, authToken, {
        operationName: 'Create',
        variables: {
          input: { workspaceId: memberWorkspaceId, name: 'owner-key', scopes: ['TASKS_CREATE'] },
        },
      });
      const keyId = (ownerCreate.body.data as { createApiKey: { apiKey: { id: string } } })
        .createApiKey.apiKey.id;

      const memberList = await gql(apiKeysQuery, memberToken, {
        operationName: 'Keys',
        variables: { workspaceId: memberWorkspaceId },
      });
      expect(errorCode(memberList.body)).toBe('NOT_FOUND');

      const memberCreate = await gql(createQuery, memberToken, {
        operationName: 'Create',
        variables: {
          input: { workspaceId: memberWorkspaceId, name: 'member-key', scopes: ['TASKS_CREATE'] },
        },
      });
      expect(errorCode(memberCreate.body)).toBe('NOT_FOUND');

      const memberRevoke = await gql(
        `mutation Revoke($id: ID!) { revokeApiKey(id: $id) { id } }`,
        memberToken,
        { operationName: 'Revoke', variables: { id: keyId } },
      );
      expect(errorCode(memberRevoke.body)).toBe('NOT_FOUND');
      expect(await revokedAtAsOwner(memberWorkspaceId, keyId)).toBeNull();
    } finally {
      await gql(`mutation Delete($id: ID!) { deleteWorkspace(id: $id) }`, authToken, {
        operationName: 'Delete',
        variables: { id: memberWorkspaceId },
      });
    }
  });

  it('serves task attachments to workspace members only, over HTTP, GraphQL and MCP', async () => {
    const prisma = createPrismaClient();
    try {
      const created = await gql(
        `mutation Create($input: CreateTaskInput!) { createTask(input: $input) { id displayId } }`,
        authToken,
        {
          operationName: 'Create',
          variables: { input: { workspaceId, title: 'Has a screenshot' } },
        },
      );
      const task = (created.body.data as { createTask: { id: string; displayId: string } })
        .createTask;
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const attachment = await prisma.taskAttachment.create({
        data: {
          taskId: task.id,
          workspaceId,
          filename: 'screenshot-1.png',
          mimeType: 'image/png',
          byteSize: bytes.byteLength,
          storageKey: attachmentStorageKey(workspaceId, randomBytes(8).toString('hex')),
        },
      });
      await createFilesystemStorage(attachmentStorageDir).put(
        attachment.storageKey,
        new Blob([bytes]),
        'image/png',
      );

      const url = `http://127.0.0.1:${TEST_PORT}/attachments/${attachment.id}`;
      const download = (token?: string) =>
        fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

      expect((await download()).status).toBe(401);
      // A real API key and a real OAuth access token are both refused: the
      // route takes session JWTs only.
      const keyRes = await gql(
        `mutation Key($input: CreateApiKeyInput!) { createApiKey(input: $input) { key } }`,
        authToken,
        {
          operationName: 'Key',
          variables: { input: { workspaceId, name: 'attachments-test', scopes: ['TASKS_CREATE'] } },
        },
      );
      const apiKey = (keyRes.body.data as { createApiKey: { key: string } }).createApiKey.key;
      expect((await download(apiKey)).status).toBe(401);
      const me = await gql('{ me { id } }', authToken);
      const previousSecret = process.env.JWT_SECRET;
      process.env.JWT_SECRET = TEST_JWT_SECRET;
      const oauthToken = await signAccessToken({
        userId: (me.body.data as { me: { id: string } }).me.id,
        clientId: 'test-client',
        resource: `http://127.0.0.1:${TEST_PORT}/mcp`,
      });
      process.env.JWT_SECRET = previousSecret;
      expect((await download(oauthToken)).status).toBe(401);
      const otherLogin = await gql(
        `mutation { login(email: "other@orca.local", password: "test-password") { token } }`,
      );
      const otherToken = (otherLogin.body.data as { login: { token: string } }).login.token;
      expect((await download(otherToken)).status).toBe(404);

      const res = await download(authToken);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);

      const preflight = await fetch(url, { method: 'OPTIONS' });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-headers')).toBe(
        'Authorization, Content-Type',
      );

      const viaGraphql = await gql(
        `query T($id: ID!) { task(id: $id) { isExternal attachments { id filename byteSize } } }`,
        authToken,
        { operationName: 'T', variables: { id: task.id } },
      );
      expect(viaGraphql.body.data).toEqual({
        task: {
          isExternal: false,
          attachments: [{ id: attachment.id, filename: 'screenshot-1.png', byteSize: 8 }],
        },
      });

      const callTool = async (name: string, args: Record<string, unknown>) => {
        const mcpRes = await fetch(`http://127.0.0.1:${TEST_PORT}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        });
        return (await mcpRes.json()) as {
          result: {
            isError?: boolean;
            content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
          };
        };
      };

      // An external task carries the untrusted-input notice in every tool result.
      await prisma.task.update({ where: { id: task.id }, data: { isExternal: true } });
      const image = await callTool('get_task_attachment', { attachmentId: attachment.id });
      expect(image.result.isError).toBeUndefined();
      expect(image.result.content[0].text).toContain('untrusted input');
      expect(image.result.content[1]).toEqual({
        type: 'image',
        mimeType: 'image/png',
        data: Buffer.from(bytes).toString('base64'),
      });
      const details = await callTool('get_task', { id: task.id });
      const parsed = JSON.parse(details.result.content[0].text!) as {
        isExternal: boolean;
        untrustedNotice?: string;
        attachments: Array<{ id: string }>;
      };
      expect(parsed.isExternal).toBe(true);
      expect(parsed.untrustedNotice).toContain('untrusted input');
      expect(parsed.attachments.map((a) => a.id)).toEqual([attachment.id]);
    } finally {
      await prisma.$disconnect();
    }
  });

  describe('signed attachment uploads', () => {
    type Result<T> = { data?: T; errors?: Array<{ message: string }> };
    const run = async <T>(query: string, variables: Record<string, unknown> = {}) =>
      (await gql(query, authToken, { operationName: 'Op', variables })).body as Result<T>;
    const encode = (text: string) => new TextEncoder().encode(text);
    const FILES: Array<[string, Uint8Array<ArrayBuffer>, string, string]> = [
      [
        'shot.png',
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png',
        'IMAGE',
      ],
      ['photo.JPG', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg', 'IMAGE'],
      ['anim.gif', encode('GIF87a\x01\x00'), 'image/gif', 'IMAGE'],
      ['shot.webp', encode('RIFF\x10\x00\x00\x00WEBPVP8 '), 'image/webp', 'IMAGE'],
      ['app.log', encode('line ✓\n'), 'text/plain', 'TEXT'],
      ['notes.md', encode('# Notes\n'), 'text/markdown', 'TEXT'],
      ['rows.csv', encode('a,b\n'), 'text/csv', 'TEXT'],
      ['state.json', encode('{}'), 'application/json', 'TEXT'],
      ['spec.pdf', encode('%PDF-1.4\n'), 'application/pdf', 'PDF'],
    ];
    const prepare = (targetType: string, targetId: string, filename: string, byteSize: number) =>
      run<{
        prepareAttachmentUpload: {
          uploadId: string;
          uploadUrl: string;
          requiredHeaders: { contentType: string };
        };
      }>(
        `mutation Op($targetType:String!,$targetId:ID!,$filename:String!,$byteSize:Int!){prepareAttachmentUpload(targetType:$targetType,targetId:$targetId,filename:$filename,mimeType:"image/png",byteSize:$byteSize){uploadId uploadUrl requiredHeaders{contentType}}}`,
        { targetType, targetId, filename, byteSize },
      );
    // Stages one file: the declared mimeType above is wrong for most and ignored.
    const stage = async (
      targetType: string,
      targetId: string,
      filename: string,
      bytes: Uint8Array<ArrayBuffer>,
    ) => {
      const ticket = (await prepare(targetType, targetId, filename, bytes.length)).data!
        .prepareAttachmentUpload;
      const put = await fetch(ticket.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': ticket.requiredHeaders.contentType },
        body: bytes,
      });
      expect(put.ok).toBe(true);
      return ticket;
    };
    const createTask = async () =>
      (
        await run<{ createTask: { id: string } }>(
          'mutation Op($input: CreateTaskInput!) { createTask(input: $input) { id } }',
          { input: { workspaceId, title: 'Takes files' } },
        )
      ).data!.createTask;
    const createProject = async () =>
      (
        await run<{ createProject: { id: string } }>(
          'mutation Op($input: CreateProjectInput!) { createProject(input: $input) { id } }',
          { input: { workspaceId, name: `Files ${Date.now()}` } },
        )
      ).data!.createProject;

    async function finalizeAcceptedTypes(targetType: 'TASK' | 'PROJECT', targetId: string) {
      const staged = await Promise.all(
        FILES.map(async ([filename, bytes, mimeType, kind]) => {
          const ticket = await stage(targetType, targetId, filename, bytes);
          expect(ticket.requiredHeaders.contentType).toBe(mimeType);
          return { ticket, filename, mimeType, kind };
        }),
      );
      // Finalize in fixture order to check the project's ordered attachment list.
      for (const { ticket, filename, mimeType, kind } of staged) {
        const final = await run<{
          finalizeAttachmentUpload: { filename: string; mimeType: string; kind: string };
        }>('mutation Op($id:ID!){finalizeAttachmentUpload(uploadId:$id){filename mimeType kind}}', {
          id: ticket.uploadId,
        });
        expect(final).toEqual({ data: { finalizeAttachmentUpload: { filename, mimeType, kind } } });
      }
    }

    const callAttachmentTool = async (name: string, args: Record<string, unknown>) => {
      const response = await fetch(`http://localhost:${TEST_PORT}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      expect(response.status).toBe(200);
      const { result } = (await response.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      expect(result.isError).not.toBe(true);
      return JSON.parse(result.content[0].text);
    };

    it('finalizes every accepted type on a task', async () => {
      const task = await createTask();
      await finalizeAcceptedTypes('TASK', task.id);
    });

    it('finalizes every accepted type on a project and serves signed downloads', async () => {
      const project = await createProject();
      await finalizeAcceptedTypes('PROJECT', project.id);
      const projectFiles = (
        await run<{
          project: { attachments: Array<{ id: string; filename: string; kind: string }> };
        }>('query Op($id:ID!){project(id:$id){attachments{id filename kind}}}', { id: project.id })
      ).data!.project.attachments;
      expect(projectFiles.map((a) => a.kind)).toEqual(FILES.map(([, , , kind]) => kind));
      const projectCsv = projectFiles.find((a) => a.filename === 'rows.csv')!;
      expect(
        await run(
          'query Op($id:ID!){projectAttachment(id:$id){filename kind} projectAttachmentContent(id:$id){text untrustedNotice}}',
          {
            id: projectCsv.id,
          },
        ),
      ).toEqual({
        data: {
          projectAttachment: { filename: 'rows.csv', kind: 'TEXT' },
          projectAttachmentContent: {
            text: 'a,b\n',
            untrustedNotice: expect.stringContaining('untrusted input'),
          },
        },
      });
      // A signed download serves a project's PDF as a download, sandboxed.
      const pdfId = projectFiles.find((a) => a.kind === 'PDF')!.id;
      const signed = (
        await run<{ attachmentDownloadUrl: string }>(
          'query Op($id:ID!){attachmentDownloadUrl(id:$id)}',
          { id: pdfId },
        )
      ).data!.attachmentDownloadUrl;
      const publicOrigin = `http://127.0.0.1:${TEST_PORT}`;
      const agentOrigin = `http://localhost:${TEST_PORT}`;
      expect(new URL(signed).origin).toBe(publicOrigin);

      const { downloadUrl } = await callAttachmentTool('get_attachment_download_url', {
        attachmentId: pdfId,
      });
      expect(new URL(downloadUrl).origin).toBe(agentOrigin);
      expect(await (await fetch(downloadUrl)).text()).toBe('%PDF-1.4\n');

      const pdf = await fetch(signed);
      expect(pdf.status).toBe(200);
      expect(pdf.headers.get('content-type')).toBe('application/pdf');
      expect(pdf.headers.get('content-disposition')).toBe('attachment; filename="spec.pdf"');
      expect(pdf.headers.get('content-security-policy')).toBe('sandbox');
    });

    it('uses the GraphQL and MCP origins for signed task uploads', async () => {
      const task = await createTask();
      const publicOrigin = `http://127.0.0.1:${TEST_PORT}`;
      const agentOrigin = `http://localhost:${TEST_PORT}`;
      const graphqlTicket = (await prepare('TASK', task.id, 'extra.txt', 3)).data!
        .prepareAttachmentUpload;
      expect(new URL(graphqlTicket.uploadUrl).origin).toBe(publicOrigin);

      const agentTicket = await callAttachmentTool('prepare_attachment_upload', {
        targetType: 'TASK',
        targetId: task.id,
        filename: 'agent.txt',
        byteSize: 3,
      });
      expect(new URL(agentTicket.uploadUrl).origin).toBe(agentOrigin);
      expect(
        (
          await fetch(agentTicket.uploadUrl, {
            method: 'PUT',
            headers: agentTicket.requiredHeaders,
            body: 'mcp',
          })
        ).status,
      ).toBe(200);
      const finalized = await run<{ finalizeAttachmentUpload: { reference: string } }>(
        'mutation Op($id:ID!){finalizeAttachmentUpload(uploadId:$id){reference}}',
        { id: agentTicket.uploadId },
      );
      expect(new URL(finalized.data!.finalizeAttachmentUpload.reference).origin).toBe(publicOrigin);
    });

    it('keeps legacy comment images and enforces the non-image count', async () => {
      const task = await createTask();
      // TASK_COMMENT: five images and three other files in one comment.
      const images = FILES.filter(([, , , kind]) => kind === 'IMAGE');
      const others = FILES.filter(([, , , kind]) => kind !== 'IMAGE');
      const mix = [...images, images[0], others[0], others[1], others[4]];
      const uploadIds = await Promise.all(
        mix.map(
          async ([filename, bytes]) =>
            (await stage('TASK_COMMENT', task.id, filename, bytes)).uploadId,
        ),
      );
      const comment = await run<{
        addComment: {
          images: Array<{ filename: string }>;
          attachments: Array<{ filename: string; kind: string }>;
        };
      }>(
        'mutation Op($taskId:ID!,$ids:[ID!]!){addComment(input:{taskId:$taskId,body:"Files",uploadIds:$ids}){images{filename} attachments{filename kind}}}',
        { taskId: task.id, ids: uploadIds },
      );
      expect(comment.errors).toBeUndefined();
      // Sorted by name; older apps read `images`, which holds only images.
      expect(comment.data!.addComment.images).toHaveLength(5);
      expect(comment.data!.addComment.attachments.map((a) => a.kind).sort()).toEqual([
        'IMAGE',
        'IMAGE',
        'IMAGE',
        'IMAGE',
        'IMAGE',
        'PDF',
        'TEXT',
        'TEXT',
      ]);
      // A fourth file that isn't an image is refused before any bytes are read.
      const tooMany = await Promise.all(
        others
          .slice(0, 4)
          .map(
            async ([filename, bytes]) =>
              (await stage('TASK_COMMENT', task.id, filename, bytes)).uploadId,
          ),
      );
      expect(
        (
          await run(
            'mutation Op($taskId:ID!,$ids:[ID!]!){addComment(input:{taskId:$taskId,body:"More",uploadIds:$ids}){id}}',
            {
              taskId: task.id,
              ids: tooMany,
            },
          )
        ).errors?.[0]?.message,
      ).toBe("At most 3 files that aren't images");
    });

    it('takes a 30 MiB comment batch and refuses larger comment and task batches', async () => {
      const task = await createTask();
      // Signed uploads add up to 30 MiB, as on main: exactly that is taken.
      const tenMiB = new Uint8Array(10 * 1024 * 1024);
      tenMiB.set(encode('%PDF-1.4\n'));
      const fullIds = [];
      for (const name of ['a.pdf', 'b.pdf', 'c.pdf'])
        fullIds.push((await stage('TASK_COMMENT', task.id, name, tenMiB)).uploadId);
      const full = await run<{ addComment: { attachments: Array<{ byteSize: number }> } }>(
        'mutation Op($taskId:ID!,$ids:[ID!]!){addComment(input:{taskId:$taskId,body:"30 MiB",uploadIds:$ids}){attachments{byteSize}}}',
        { taskId: task.id, ids: fullIds },
      );
      expect(full.errors).toBeUndefined();
      expect(full.data!.addComment.attachments.reduce((n, a) => n + a.byteSize, 0)).toBe(
        30 * 1024 * 1024,
      );
      // One byte more is refused from the sizes staged at prepare, before any
      // bytes are read, so these are never PUT.
      const overIds = async (targetType: string) => {
        const ids = [];
        for (const [name, size] of [
          ['a.pdf', tenMiB.length],
          ['b.pdf', tenMiB.length],
          ['c.pdf', tenMiB.length],
          ['d.png', 1],
        ] as const)
          ids.push(
            (await prepare(targetType, task.id, name, size)).data!.prepareAttachmentUpload.uploadId,
          );
        return ids;
      };
      expect(
        (
          await run(
            'mutation Op($taskId:ID!,$ids:[ID!]!){addComment(input:{taskId:$taskId,body:"Over",uploadIds:$ids}){id}}',
            { taskId: task.id, ids: await overIds('TASK_COMMENT') },
          )
        ).errors?.[0]?.message,
      ).toBe('Attachments may add up to 30 MiB');
      expect(
        (
          await run(
            'mutation Op($taskId:ID!,$ids:[ID!]!){attachUploadedImages(taskId:$taskId,uploadIds:$ids){id}}',
            { taskId: task.id, ids: await overIds('TASK') },
          )
        ).errors?.[0]?.message,
      ).toBe('Attachments may add up to 30 MiB');
    });

    it('refuses mismatched bytes, unsafe text and invalid upload declarations', async () => {
      const task = await createTask();
      // Bytes that don't match the name are refused when the upload is claimed.
      const fake = await stage('TASK', task.id, 'fake.pdf', encode('not a pdf'));
      expect(
        (
          await run('mutation Op($id:ID!){finalizeAttachmentUpload(uploadId:$id){id}}', {
            id: fake.uploadId,
          })
        ).errors?.[0]?.message,
      ).toBe('"fake.pdf" is not a valid PDF file');
      const escaped = await stage('TASK', task.id, 'notes.md', encode('ok\n\u001b]8;;x\u001b\\'));
      expect(
        (
          await run('mutation Op($id:ID!){finalizeAttachmentUpload(uploadId:$id){id}}', {
            id: escaped.uploadId,
          })
        ).errors?.[0]?.message,
      ).toContain('"notes.md" contains U+001B on line 2');
      // And names Orca doesn't take, or sizes over a type's limit, at prepare.
      expect((await prepare('TASK', task.id, 'logo.svg', 10)).errors?.[0]?.message).toContain(
        "isn't a type Orca accepts",
      );
      expect(
        (await prepare('TASK', task.id, 'big.json', 2 * 1024 * 1024 + 1)).errors?.[0]?.message,
      ).toBe('"big.json" must be 1 byte to 2 MiB, the limit for application/json');
    });

    it('attaches signed uploads to a decision answer', async () => {
      const me = (await run<{ me: { id: string } }>('query Op { me { id } }')).data!.me.id;
      // DECISION_ANSWER: a PDF and a text file with the answer.
      const decision = (
        await run<{ createDecision: { id: string; updatedAt: string } }>(
          'mutation Op($input: CreateDecisionInput!) { createDecision(input: $input) { id updatedAt } }',
          { input: { workspaceId, question: 'Which file?', deciderId: me } },
        )
      ).data!.createDecision;
      const answerIds = [
        (await stage('DECISION_ANSWER', decision.id, 'spec.pdf', encode('%PDF-1.4\n'))).uploadId,
        (await stage('DECISION_ANSWER', decision.id, 'why.md', encode('Because\n'))).uploadId,
      ];
      const answered = await run<{
        answerDecision: {
          images: unknown[];
          attachments: Array<{ filename: string; kind: string }>;
        };
      }>(
        'mutation Op($id:ID!,$input:AnswerDecisionInput!){answerDecision(id:$id,input:$input){images{id} attachments{filename kind}}}',
        {
          id: decision.id,
          input: { answer: 'See files', ifUpdatedAt: decision.updatedAt, uploadIds: answerIds },
        },
      );
      expect(answered).toEqual({
        data: {
          answerDecision: {
            images: [],
            attachments: [
              { filename: 'spec.pdf', kind: 'PDF' },
              { filename: 'why.md', kind: 'TEXT' },
            ],
          },
        },
      });
    });
  });

  describe('public API', () => {
    // The test database persists between local runs, so keys differ per run.
    const runId = Date.now();
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

    const createKey = async (scopes: string[]) => {
      const res = await gql(
        `mutation Key($input: CreateApiKeyInput!) {
          createApiKey(input: $input) { key apiKey { id } }
        }`,
        authToken,
        {
          operationName: 'Key',
          variables: { input: { workspaceId, name: 'intake-test', scopes } },
        },
      );
      return (res.body.data as { createApiKey: { key: string; apiKey: { id: string } } })
        .createApiKey;
    };

    // Builds the multipart body up front, so the request carries a Content-Length.
    const postTask = async (
      key: string | null,
      idempotencyKey: string | null,
      task: unknown,
      files: Array<{ bytes: Uint8Array<ArrayBuffer>; type: string; filename?: string }> = [],
      extraParts: Array<[string, string]> = [],
    ) => {
      const form = new FormData();
      form.set(
        'task',
        new Blob([typeof task === 'string' ? task : JSON.stringify(task)], {
          type: 'application/json',
        }),
        'task.json',
      );
      files.forEach((f, i) =>
        form.append('attachment', new Blob([f.bytes], { type: f.type }), f.filename ?? `f${i}.png`),
      );
      for (const [name, value] of extraParts) form.append(name, value);
      const encoded = new Request('http://x', { method: 'POST', body: form });
      const headers: Record<string, string> = {
        'Content-Type': encoded.headers.get('content-type')!,
      };
      if (key) headers.Authorization = `Bearer ${key}`;
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: await encoded.arrayBuffer(),
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };

    const purge = async (key: string, ref: string) => {
      const res = await fetch(
        `http://127.0.0.1:${TEST_PORT}/api/v1/external-tasks?externalUserRef=${ref}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${key}` } },
      );
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };

    it('creates an external task with an attachment, once per Idempotency-Key', async () => {
      const { key } = await createKey(['TASKS_CREATE']);
      const labelRes = await gql(
        `mutation L($input: CreateLabelInput!) { createLabel(input: $input) { id } }`,
        authToken,
        {
          operationName: 'L',
          variables: {
            input: { workspaceId, name: `Intake Bug ${Date.now()}`, color: '#EB5757' },
          },
        },
      );
      const labelId = (labelRes.body.data as { createLabel: { id: string } }).createLabel.id;
      const task = {
        title: 'Bug report [bug]: feed is empty',
        description: 'The feed shows nothing.',
        labelIds: [labelId],
        externalUserRef: `ref-intake-${runId}`,
      };

      const first = await postTask(key, `cut-bug-report:1-${runId}`, task, [
        { bytes: PNG, type: 'image/png' },
      ]);
      expect(first.status).toBe(201);
      const replay = await postTask(key, `cut-bug-report:1-${runId}`, task, [
        { bytes: PNG, type: 'image/png' },
      ]);
      expect(replay).toEqual({ status: 200, body: first.body });

      const created = await gql(
        `query T($id: ID!) {
          task(id: $id) { isExternal title labels { id } attachments { id filename mimeType } }
        }`,
        authToken,
        { operationName: 'T', variables: { id: first.body.id } },
      );
      const fetched = (
        created.body.data as {
          task: {
            isExternal: boolean;
            title: string;
            labels: Array<{ id: string }>;
            attachments: Array<{ id: string; filename: string; mimeType: string }>;
          };
        }
      ).task;
      expect(fetched).toMatchObject({
        isExternal: true,
        title: task.title,
        labels: [{ id: labelId }],
        attachments: [{ filename: 'attachment-1.png', mimeType: 'image/png' }],
      });
      const download = await fetch(
        `http://127.0.0.1:${TEST_PORT}/attachments/${fetched.attachments[0].id}`,
        { headers: { Authorization: `Bearer ${authToken}` } },
      );
      expect(new Uint8Array(await download.arrayBuffer())).toEqual(PNG);

      const prisma = createPrismaClient();
      try {
        expect(await prisma.task.count({ where: { externalUserRef: task.externalUserRef } })).toBe(
          1,
        );

        // A key whose request is still running gets 409.
        await prisma.apiIdempotencyKey.create({
          data: {
            workspaceId,
            key: `cut-bug-report:in-progress-${runId}`,
            reservationId: 'still-running',
            fingerprint: await requestFingerprint(JSON.stringify(task), []),
            pendingStorageKeys: [],
          },
        });
        const busy = await postTask(key, `cut-bug-report:in-progress-${runId}`, task);
        expect(busy.status).toBe(409);

        // The same key with a different request is refused.
        const reused = await postTask(key, `cut-bug-report:1-${runId}`, { title: 'Other' });
        expect(reused.status).toBe(422);
      } finally {
        await prisma.$disconnect();
      }
    });

    it('refuses bad keys, missing scopes and invalid requests', async () => {
      const task = { title: 'Refused' };
      expect((await postTask(null, 'k', task)).status).toBe(401);
      expect((await postTask('orca_unknown', 'k', task)).status).toBe(401);
      expect((await postTask(authToken, 'k', task)).status).toBe(401);

      const revoked = await createKey(['TASKS_CREATE']);
      await gql(`mutation R($id: ID!) { revokeApiKey(id: $id) { id } }`, authToken, {
        operationName: 'R',
        variables: { id: revoked.apiKey.id },
      });
      expect((await postTask(revoked.key, 'k', task)).status).toBe(401);

      const deleteOnly = await createKey(['TASKS_DELETE_EXTERNAL']);
      expect((await postTask(deleteOnly.key, 'k', task)).status).toBe(403);

      const { key } = await createKey(['TASKS_CREATE']);
      expect((await postTask(key, null, task)).status).toBe(400);
      expect((await postTask(key, 'k2', '{not json')).status).toBe(400);
      expect((await postTask(key, 'k3', { title: '' })).status).toBe(400);
      const unknownField = await postTask(key, 'k3b', { title: 'x', status: 'DONE' });
      expect(unknownField.status).toBe(400);
      expect(unknownField.body).toEqual({
        error: { code: 'invalid_request', message: 'task: Unrecognized key: "status"' },
      });
      expect(
        (await postTask(key, 'k4', task, [{ bytes: new Uint8Array([1, 2, 3]), type: 'image/png' }]))
          .status,
      ).toBe(400);
      expect((await postTask(key, 'k5', { title: 'x', labelIds: ['missing'] })).status).toBe(403);
      expect((await postTask(key, 'k6', task, [], [['task', '{"title":"second"}']])).status).toBe(
        400,
      );
      expect((await postTask(key, 'k7', task, [], [['note', 'unexpected']])).status).toBe(400);
    });

    const MiB = 1024 * 1024;
    const encode = (text: string) => new TextEncoder().encode(text);
    // One file of each accepted type, named as a sender would name it.
    const SAMPLES = {
      'shot.png': PNG,
      'photo.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
      'photo.jpeg': new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 3, 4]),
      'anim.gif': encode('GIF89a\x01\x00'),
      'shot.webp': encode('RIFF\x10\x00\x00\x00WEBPVP8 '),
      'logs.txt': encode('launch ok\nfeed: 0 items ✓\n'),
      'app.log': encode('app line\n'),
      'notes.md': encode('# Notes\n- one\n'),
      'rows.csv': encode('a,b\n1,2\n'),
      'state.json': encode('{"ok":true}\n'),
      'report.pdf': encode('%PDF-1.7\n%\n'),
    };
    type Listed = { id: string; filename: string; mimeType: string; kind: string };
    const listAttachments = async (taskId: string) =>
      (
        (
          await gql(
            `query T($id: ID!) { task(id: $id) { attachments { id filename mimeType kind } } }`,
            authToken,
            { operationName: 'T', variables: { id: taskId } },
          )
        ).body.data as { task: { attachments: Listed[] } }
      ).task.attachments;

    // Orca knows a type only by its filename's extension and the bytes, and
    // the server parses the body with Bun's multipart parser, so each name a
    // sender may use goes through it here.
    it.each([
      ['shot.png', 'image/png', 'IMAGE', 'attachment-1.png', 'image/png', 'inline'],
      ['photo.jpg', 'image/jpeg', 'IMAGE', 'attachment-1.jpg', 'image/jpeg', 'inline'],
      ['photo.jpeg', 'image/jpeg', 'IMAGE', 'attachment-1.jpg', 'image/jpeg', 'inline'],
      ['anim.gif', 'image/gif', 'IMAGE', 'attachment-1.gif', 'image/gif', 'inline'],
      ['shot.webp', 'image/webp', 'IMAGE', 'attachment-1.webp', 'image/webp', 'inline'],
      [
        'logs.txt',
        'text/plain',
        'TEXT',
        'attachment-1.txt',
        'text/plain; charset=utf-8',
        'attachment',
      ],
      [
        'app.log',
        'text/plain',
        'TEXT',
        'attachment-1.txt',
        'text/plain; charset=utf-8',
        'attachment',
      ],
      [
        'notes.md',
        'text/markdown',
        'TEXT',
        'attachment-1.md',
        'text/markdown; charset=utf-8',
        'attachment',
      ],
      ['rows.csv', 'text/csv', 'TEXT', 'attachment-1.csv', 'text/csv; charset=utf-8', 'attachment'],
      [
        'state.json',
        'application/json',
        'TEXT',
        'attachment-1.json',
        'application/json; charset=utf-8',
        'attachment',
      ],
      ['report.pdf', 'application/pdf', 'PDF', 'attachment-1.pdf', 'application/pdf', 'attachment'],
    ] as const)(
      'takes %s through the real multipart parser as %s and serves it',
      async (name, mimeType, kind, filename, servedType, disposition) => {
        const { key } = await createKey(['TASKS_CREATE']);
        const bytes = SAMPLES[name];
        // The declared type is wrong on purpose: Orca never reads it.
        const made = await postTask(key, `type-${name}-${runId}`, { title: name }, [
          { bytes, type: 'application/octet-stream', filename: name },
        ]);
        expect(made.status).toBe(201);
        const [attachment] = await listAttachments(made.body.id as string);
        expect(attachment).toMatchObject({ filename, mimeType, kind });

        const download = await fetch(`http://127.0.0.1:${TEST_PORT}/attachments/${attachment.id}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        expect(download.status).toBe(200);
        expect(download.headers.get('content-type')).toBe(servedType);
        expect(download.headers.get('content-disposition')).toBe(
          `${disposition}; filename="${filename}"`,
        );
        expect(download.headers.get('content-security-policy')).toBe(
          kind === 'IMAGE' ? null : 'sandbox',
        );
        expect(download.headers.get('x-content-type-options')).toBe('nosniff');
        expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);

        const content = await gql(
          `query C($id: ID!) { taskAttachmentContent(id: $id) { contentBase64 text untrustedNotice } }`,
          authToken,
          { operationName: 'C', variables: { id: attachment.id } },
        );
        expect(content.body.data).toEqual({
          taskAttachmentContent: {
            // Filled for every kind, for desktop apps that read only contentBase64.
            contentBase64: Buffer.from(bytes).toString('base64'),
            text: kind === 'TEXT' ? new TextDecoder().decode(bytes) : null,
            untrustedNotice: kind === 'IMAGE' ? null : expect.stringContaining('untrusted input'),
          },
        });
      },
    );

    it('takes five images and three other files, and refuses more, mismatches and unsafe text', async () => {
      const { key } = await createKey(['TASKS_CREATE']);
      const file = (name: keyof typeof SAMPLES, filename: string = name) => ({
        bytes: SAMPLES[name],
        type: 'text/plain',
        filename,
      });
      const images = Array.from({ length: 5 }, () => file('shot.png'));
      const others = [file('logs.txt'), file('report.pdf'), file('state.json')];
      const made = await postTask(key, `mix-1-${runId}`, { title: 'Mix' }, [...images, ...others]);
      expect(made.status).toBe(201);
      expect((await listAttachments(made.body.id as string)).map((a) => a.filename)).toEqual([
        'attachment-1.png',
        'attachment-2.png',
        'attachment-3.png',
        'attachment-4.png',
        'attachment-5.png',
        'attachment-6.txt',
        'attachment-7.pdf',
        'attachment-8.json',
      ]);

      const refused = async (suffix: string, files: ReturnType<typeof file>[]) => {
        const res = await postTask(key, `mix-${suffix}-${runId}`, { title: suffix }, files);
        expect(res.status).toBe(400);
        return (res.body as { error: { message: string } }).error.message;
      };
      expect(await refused('4-files', [...others, file('notes.md')])).toBe(
        "At most 3 files that aren't images",
      );
      expect(await refused('6-images', [...images, file('shot.png')])).toBe('At most 5 images');
      expect(await refused('9', [...images, ...others, file('notes.md')])).toBe(
        'At most 5 images and 3 other files',
      );
      // The type comes from the name, and the bytes must match it.
      expect(await refused('png-as-pdf', [file('shot.png', 'shot.pdf')])).toBe(
        'Attachment 1 is not a valid PDF file',
      );
      expect(await refused('pdf-as-png', [file('report.pdf', 'report.png')])).toBe(
        'Attachment 1 is not a valid PNG file',
      );
      expect(await refused('png-as-json', [file('shot.png', 'r.json')])).toBe(
        'Attachment 1 is not valid UTF-8',
      );
      expect(await refused('no-name', [file('logs.txt', 'bugreport')])).toContain(
        "Orca takes each file's type from its filename's extension",
      );
      expect(
        await refused('svg', [
          { bytes: encode('<svg/>'), type: 'image/svg+xml', filename: 'a.svg' },
        ]),
      ).toContain("isn't a type Orca accepts");
      // A terminal escape (ESC), or its C1 form (U+009B is CSI to xterm.js), is refused
      // in every text type, so it never reaches a terminal.
      for (const name of ['a.txt', 'a.md', 'a.csv', 'a.json']) {
        expect(
          await refused(`esc-${name}`, [
            { bytes: encode('ok\n\u001b[2J\n'), type: 'text/plain', filename: name },
          ]),
        ).toContain('Attachment 1 contains U+001B on line 2');
        expect(
          await refused(`c1-${name}`, [
            { bytes: encode('ok\n\u009b2J\n'), type: 'text/plain', filename: name },
          ]),
        ).toContain('Attachment 1 contains U+009B on line 2');
      }
      expect(
        await refused('big-md', [
          { bytes: new Uint8Array(2 * MiB + 1).fill(0x61), type: 'text/plain', filename: 'a.md' },
        ]),
      ).toBe('Attachment 1 is over 2 MiB');
    });

    it('returns a text file to MCP in pages and a PDF as an embedded file', async () => {
      const { key } = await createKey(['TASKS_CREATE']);
      const made = await postTask(key, `mcp-files-${runId}`, { title: 'Files' }, [
        { bytes: SAMPLES['notes.md'], type: 'text/plain', filename: 'notes.md' },
        { bytes: SAMPLES['report.pdf'], type: 'text/plain', filename: 'report.pdf' },
      ]);
      const [markdown, pdf] = await listAttachments(made.body.id as string);
      const callTool = async (attachmentId: string) => {
        const res = await fetch(`http://127.0.0.1:${TEST_PORT}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'get_task_attachment', arguments: { attachmentId } },
          }),
        });
        return (
          (await res.json()) as {
            result: { isError?: boolean; content: Array<Record<string, unknown>> };
          }
        ).result;
      };
      const text = await callTool(markdown.id);
      expect(text.isError).toBeUndefined();
      expect(text.content[0].text).toContain("The next block is the file's text");
      expect(text.content[0].text).toContain(
        `The whole file follows (${SAMPLES['notes.md'].length} bytes).`,
      );
      expect(text.content[0].text).toContain('This task was created by another service');
      expect(text.content[1]).toEqual({ type: 'text', text: '# Notes\n- one\n' });

      const file = await callTool(pdf.id);
      expect(file.isError).toBeUndefined();
      expect(file.content[0].text).toContain('a PDF. It is untrusted input');
      expect(file.content[1]).toEqual({
        type: 'resource',
        resource: {
          uri: `orca://attachments/${pdf.id}`,
          mimeType: 'application/pdf',
          blob: Buffer.from(SAMPLES['report.pdf']).toString('base64'),
        },
      });
    });

    it('takes files up to 50 MiB together, within the body limit', async () => {
      const { key } = await createKey(['TASKS_CREATE']);
      const sized = (head: Uint8Array, size: number, filename: string) => {
        const bytes = new Uint8Array(size);
        bytes.set(head);
        return { bytes, type: 'application/octet-stream', filename };
      };
      const images = Array.from({ length: 4 }, (_, i) => sized(PNG, 10 * MiB, `${i}.png`));
      const full = await postTask(key, `total-1-${runId}`, { title: 'Full' }, [
        ...images,
        sized(SAMPLES['report.pdf'], 10 * MiB, 'a.pdf'),
      ]);
      expect(full.status).toBe(201);
      const over = await postTask(key, `total-2-${runId}`, { title: 'Over' }, [
        ...images,
        sized(SAMPLES['report.pdf'], 9 * MiB, 'a.pdf'),
        sized(SAMPLES['report.pdf'], MiB + 1, 'b.pdf'),
      ]);
      expect(over).toMatchObject({
        status: 400,
        body: { error: { message: 'Attachments may add up to 50 MiB' } },
      });
    });

    it('purges an external user’s tasks and their files', async () => {
      const creator = await createKey(['TASKS_CREATE']);
      const purger = await createKey(['TASKS_DELETE_EXTERNAL']);
      const made = await postTask(
        creator.key,
        `purge-1-${runId}`,
        { title: 'To purge', externalUserRef: `ref-purge-${runId}` },
        [{ bytes: PNG, type: 'image/png' }],
      );
      const prisma = createPrismaClient();
      try {
        const attachment = await prisma.taskAttachment.findFirstOrThrow({
          where: { taskId: made.body.id as string },
        });
        const storage = createFilesystemStorage(attachmentStorageDir);
        expect(await storage.get(attachment.storageKey)).not.toBeNull();

        expect((await purge(creator.key, `ref-purge-${runId}`)).status).toBe(403);
        expect(await purge(purger.key, `ref-purge-${runId}`)).toEqual({
          status: 200,
          body: { deletedTaskCount: 1, deletedTaskDisplayIds: [made.body.displayId] },
        });
        expect(await prisma.task.findUnique({ where: { id: made.body.id as string } })).toBeNull();
        expect(await storage.get(attachment.storageKey)).toBeNull();
        expect(await purge(purger.key, `ref-purge-${runId}`)).toEqual({
          status: 200,
          body: { deletedTaskCount: 0, deletedTaskDisplayIds: [] },
        });
        expect((await purge(purger.key, 'bad ref')).status).toBe(400);
      } finally {
        await prisma.$disconnect();
      }
    });
    it('cleans up after a failure and lets the retry succeed', async () => {
      const { key } = await createKey(['TASKS_CREATE']);
      const task = { title: 'Retried', externalUserRef: `ref-retry-${runId}` };
      // Storage fails: a file stands where the workspace's attachment folder goes.
      const folder = join(attachmentStorageDir, 'attachments', workspaceId);
      const moved = `${folder}.moved-${runId}`;
      mkdirSync(join(attachmentStorageDir, 'attachments'), { recursive: true });
      if (existsSync(folder)) renameSync(folder, moved);
      writeFileSync(folder, 'not a folder');
      let failed;
      try {
        failed = await postTask(key, `retry-${runId}`, task, [{ bytes: PNG, type: 'image/png' }]);
      } finally {
        rmSync(folder, { force: true });
        if (existsSync(moved)) renameSync(moved, folder);
      }
      expect(failed.status).toBe(500);

      const prisma = createPrismaClient();
      try {
        expect(
          await prisma.apiIdempotencyKey.findUnique({
            where: { workspaceId_key: { workspaceId, key: `retry-${runId}` } },
          }),
        ).toBeNull();
      } finally {
        await prisma.$disconnect();
      }
      const retried = await postTask(key, `retry-${runId}`, task, [
        { bytes: PNG, type: 'image/png' },
      ]);
      expect(retried.status).toBe(201);
    });

    it('after a purge, refuses both a retried create and new tasks for the person', async () => {
      const creator = await createKey(['TASKS_CREATE']);
      const purger = await createKey(['TASKS_DELETE_EXTERNAL']);
      const ref = `ref-gone-${runId}`;
      const task = { title: 'Gone soon', externalUserRef: ref };
      const made = await postTask(creator.key, `gone-${runId}`, task);
      expect(made.status).toBe(201);

      // A person's task linked to the external one, and an audit event on it.
      const linked = await gql(
        `mutation C($input: CreateTaskInput!) { createTask(input: $input) { id } }`,
        authToken,
        { operationName: 'C', variables: { input: { workspaceId, title: 'Linked by a person' } } },
      );
      const linkedId = (linked.body.data as { createTask: { id: string } }).createTask.id;
      await gql(
        `mutation R($input: CreateTaskRelationshipInput!) { createTaskRelationship(input: $input) { id } }`,
        authToken,
        {
          operationName: 'R',
          variables: {
            input: { sourceTaskId: linkedId, targetTaskId: made.body.id, type: 'RELATES_TO' },
          },
        },
      );

      // A person's sub-task under the external one.
      const child = await gql(
        `mutation C($input: CreateTaskInput!) { createTask(input: $input) { id } }`,
        authToken,
        {
          operationName: 'C',
          variables: { input: { workspaceId, title: 'Sub-task', parentId: made.body.id } },
        },
      );
      const childId = (child.body.data as { createTask: { id: string } }).createTask.id;

      const purged = await purge(purger.key, ref);
      expect(purged).toEqual({
        status: 200,
        body: { deletedTaskCount: 1, deletedTaskDisplayIds: [made.body.displayId] },
      });

      expect((await postTask(creator.key, `gone-${runId}`, task)).status).toBe(410);
      expect((await postTask(creator.key, `gone-new-${runId}`, task)).status).toBe(410);

      const prisma = createPrismaClient();
      try {
        expect(await prisma.auditEvent.count({ where: { entityId: made.body.id as string } })).toBe(
          0,
        );
        expect(await prisma.taskRelationship.count({ where: { sourceTaskId: linkedId } })).toBe(0);
        // The sub-task stays, as a top-level task.
        expect(await prisma.task.findUnique({ where: { id: childId } })).toMatchObject({
          parentId: null,
        });
      } finally {
        await prisma.$disconnect();
      }
    });
  });

  it('keeps sub-tasks a tree, and detaches them when the parent is archived', async () => {
    const run = async <T>(query: string, variables: Record<string, unknown>) => {
      const res = await gql(query, authToken, { operationName: 'Op', variables });
      return res.body as { data?: T; errors?: Array<{ message: string }> };
    };
    const create = async (title: string, parentId?: string) =>
      (
        await run<{ createTask: { id: string; parentId: string | null } }>(
          `mutation Op($input: CreateTaskInput!) { createTask(input: $input) { id parentId } }`,
          { input: { workspaceId, title, parentId } },
        )
      ).data!.createTask;
    const setParent = (id: string, parentId: string | null) =>
      run<{ updateTask: { id: string; parentId: string | null } }>(
        `mutation Op($id: ID!, $input: UpdateTaskInput!) { updateTask(id: $id, input: $input) { id parentId } }`,
        { id, input: { parentId } },
      );

    const root = await create('Root');
    const child = await create('Child', root.id);
    const grandchild = await create('Grandchild', child.id);
    expect(child.parentId).toBe(root.id);

    // Moving the root under its own grandchild would make a loop.
    const loop = await setParent(root.id, grandchild.id);
    expect(loop.errors?.[0]?.message).toBe('A task cannot be moved under one of its own sub-tasks');
    expect((await setParent(root.id, root.id)).errors?.[0]?.message).toBe(
      'A task cannot be its own parent',
    );

    // Two opposite moves at once: the workspace lock lets one through, never both.
    const other = await create('Other');
    const [a, b] = await Promise.all([setParent(other.id, root.id), setParent(root.id, other.id)]);
    expect([a, b].filter((r) => r.errors).length).toBe(1);
    await setParent(root.id, null);
    await setParent(other.id, null);

    const tree = await run<{
      task: {
        subTasks: Array<{ id: string; parent: { id: string }; subTasks: Array<{ id: string }> }>;
      };
    }>(`query Op($id: ID!) { task(id: $id) { subTasks { id parent { id } subTasks { id } } } }`, {
      id: root.id,
    });
    expect(tree.data!.task.subTasks).toEqual([
      { id: child.id, parent: { id: root.id }, subTasks: [{ id: grandchild.id }] },
    ]);

    await run(`mutation Op($id: ID!) { archiveTask(id: $id) { id } }`, { id: child.id });
    const after = await run<{ task: { parentId: string | null; parent: null } }>(
      `query Op($id: ID!) { task(id: $id) { parentId parent { id } } }`,
      { id: grandchild.id },
    );
    expect(after.data!.task).toEqual({ parentId: null, parent: null });
    const rootAfter = await run<{ task: { subTasks: unknown[] } }>(
      `query Op($id: ID!) { task(id: $id) { subTasks { id } } }`,
      { id: root.id },
    );
    expect(rootAfter.data!.task.subTasks).toEqual([]);
    expect((await setParent(child.id, other.id)).errors?.[0]?.message).toBe(
      'An archived task cannot be moved',
    );
  });

  it('keeps decisions: asked by an agent, answered by the decider only, reopened and cancelled', async () => {
    type Result<T> = {
      data?: T;
      errors?: Array<{ message: string; extensions?: { code?: string } }>;
    };
    const run = async <T>(token: string, query: string, variables: Record<string, unknown> = {}) =>
      (await gql(query, token, { operationName: 'Op', variables })).body as Result<T>;
    const fields = `id displayId number question status options { key title consequence }
      recommendedOption recommendationReason chosenOption answer answeredAt
      askedBy { type name user { id } } decider { id } answeredBy { id } blockedTasks { id }`;
    type DecisionData = {
      id: string;
      displayId: string;
      status: string;
      options: Array<{ key: string; title: string; consequence: string | null }>;
      recommendedOption: string | null;
      chosenOption: string | null;
      answer: string | null;
      answeredAt: string | null;
      askedBy: { type: string; name: string; user: { id: string } | null };
      decider: { id: string };
      answeredBy: { id: string } | null;
      blockedTasks: Array<{ id: string }>;
    };

    // A separate workspace, so adding a member doesn't change the shared one.
    const slug = 'decision-room';
    const ws = await run<{ createWorkspace: { id: string } }>(
      authToken,
      `mutation Op($input: CreateWorkspaceInput!) { createWorkspace(input: $input) { id } }`,
      { input: { name: 'Decision room', slug } },
    );
    const roomId = ws.data!.createWorkspace.id;
    try {
      const added = await run<{ addMember: { invitation?: { id: string } } }>(
        authToken,
        `mutation Op($input: AddMemberInput!) {
          addMember(input: $input) {
            ... on MemberAdded { member { id } }
            ... on InvitationCreated { invitation { id } }
          }
        }`,
        { input: { workspaceId: roomId, email: 'other@orca.local', role: 'MEMBER' } },
      );
      const otherToken = await loginAs('other@orca.local');
      if (added.data!.addMember.invitation) {
        await run(otherToken, `mutation Op($id: ID!) { acceptInvitation(id: $id) { id } }`, {
          id: added.data!.addMember.invitation.id,
        });
      }
      const meId = (await run<{ me: { id: string } }>(authToken, `query Op { me { id } }`)).data!.me
        .id;
      const otherId = (await run<{ me: { id: string } }>(otherToken, `query Op { me { id } }`))
        .data!.me.id;
      const task = (
        await run<{ createTask: { id: string } }>(
          authToken,
          `mutation Op($input: CreateTaskInput!) { createTask(input: $input) { id } }`,
          { input: { workspaceId: roomId, title: 'Waits on a decision' } },
        )
      ).data!.createTask;

      const create = (input: Record<string, unknown>) =>
        run<{ createDecision: DecisionData }>(
          authToken,
          `mutation Op($input: CreateDecisionInput!) { createDecision(input: $input) { ${fields} } }`,
          { input: { workspaceId: roomId, deciderId: otherId, ...input } },
        );

      const nameless = await create({ question: 'Which?', askerType: 'AGENT' });
      expect(nameless.errors?.[0]?.message).toBe('An agent asker needs askerName');
      const namedPerson = await create({ question: 'Which?', askerName: 'Someone else' });
      expect(namedPerson.errors?.[0]?.message).toBe(
        'askerName is only for an agent or bot; a person asker is the account filing it',
      );
      const outsiderDecider = await run(
        authToken,
        `mutation Op($input: CreateDecisionInput!) { createDecision(input: $input) { id } }`,
        { input: { workspaceId, question: 'Which?', deciderId: otherId } },
      );
      expect(outsiderDecider.errors?.[0]?.message).toBe(
        'The decider must be a member of the workspace',
      );

      const made = await create({
        question: '  Ship the beta to everyone?  ',
        options: [
          { title: 'Ship now', consequence: 'Everyone gets it today' },
          { title: 'Wait a week' },
        ],
        recommendedOption: 'b',
        recommendationReason: 'Two crashes are still open',
        askerType: 'AGENT',
        askerName: 'Pillar loop',
        blockedTaskIds: [task.id, task.id],
      });
      expect(made.errors).toBeUndefined();
      const decision = made.data!.createDecision;
      expect(decision).toMatchObject({
        displayId: 'DECISION-ROOM-D1',
        status: 'OPEN',
        options: [
          { key: 'A', title: 'Ship now', consequence: 'Everyone gets it today' },
          { key: 'B', title: 'Wait a week', consequence: null },
        ],
        recommendedOption: 'B',
        askedBy: { type: 'AGENT', name: 'Pillar loop', user: { id: meId } },
        decider: { id: otherId },
        answeredBy: null,
        blockedTasks: [{ id: task.id }],
      });
      expect(made.data!.createDecision).toHaveProperty('question', 'Ship the beta to everyone?');

      // Found by its display ID, in any case, and from the task it blocks.
      const byDisplayId = await run<{ decision: { id: string } }>(
        otherToken,
        `query Op($id: ID!) { decision(id: $id) { id } }`,
        { id: 'decision-room-d1' },
      );
      expect(byDisplayId.data!.decision.id).toBe(decision.id);
      const blocking = await run<{ task: { blockingDecisions: Array<{ id: string }> } }>(
        authToken,
        `query Op($id: ID!) { task(id: $id) { blockingDecisions { id } } }`,
        { id: task.id },
      );
      expect(blocking.data!.task.blockingDecisions).toEqual([{ id: decision.id }]);

      // The MCP tools reach the same decision.
      const mcp = await fetch(`http://127.0.0.1:${TEST_PORT}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${otherToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_decisions', arguments: {} },
        }),
      });
      const listed = (await mcp.json()) as { result: { content: Array<{ text: string }> } };
      expect(JSON.parse(listed.result.content[0].text)).toContainEqual(
        expect.objectContaining({ displayId: 'DECISION-ROOM-D1', status: 'OPEN' }),
      );

      const mine = async (token: string, status?: string) =>
        (
          await run<{ myDecisions: Array<{ id: string }> }>(
            token,
            `query Op($status: DecisionStatus) { myDecisions(status: $status) { id } }`,
            status === undefined ? {} : { status },
          )
        ).data!.myDecisions.map((d) => d.id);
      expect(await mine(otherToken)).toContain(decision.id);
      expect(await mine(authToken)).not.toContain(decision.id);

      const update = (input: Record<string, unknown>) =>
        run<{ updateDecision: DecisionData }>(
          authToken,
          `mutation Op($id: ID!, $input: UpdateDecisionInput!) { updateDecision(id: $id, input: $input) { ${fields} } }`,
          { id: decision.id, input },
        );
      // The recommended option goes with the options that replace it.
      const fewer = await update({
        options: [{ title: 'Ship now' }],
        removeBlockedTaskIds: [task.id],
      });
      expect(fewer.errors).toBeUndefined();
      expect(fewer.data!.updateDecision).toMatchObject({
        options: [{ key: 'A', title: 'Ship now' }],
        recommendedOption: null,
        blockedTasks: [],
      });
      expect((await update({ recommendedOption: 'C' })).errors?.[0]?.message).toBe(
        'recommendedOption must be one of the option keys: A',
      );
      const again = await update({
        options: [{ title: 'Ship now' }, { title: 'Wait a week' }],
        recommendedOption: 'B',
        addBlockedTaskIds: [task.id],
      });
      expect(again.data!.updateDecision).toMatchObject({
        recommendedOption: 'B',
        blockedTasks: [{ id: task.id }],
      });
      // New options clear the recommendation even when its key is still there,
      // because B may now be another option.
      const reordered = await update({
        options: [{ title: 'Wait a week' }, { title: 'Ship now' }],
      });
      expect(reordered.data!.updateDecision).toMatchObject({
        recommendedOption: null,
        recommendationReason: null,
      });

      // Only the member who filed a decision or its decider can hand it on.
      const theirs = (
        await run<{ createDecision: DecisionData }>(
          otherToken,
          `mutation Op($input: CreateDecisionInput!) { createDecision(input: $input) { ${fields} } }`,
          { input: { workspaceId: roomId, deciderId: otherId, question: 'Rename the room?' } },
        )
      ).data!.createDecision;
      const takeover = await run(
        authToken,
        `mutation Op($id: ID!, $input: UpdateDecisionInput!) { updateDecision(id: $id, input: $input) { id } }`,
        { id: theirs.id, input: { deciderId: meId } },
      );
      expect(takeover.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      const theirsAnswered = await run(
        otherToken,
        `mutation Op($id: ID!, $input: AnswerDecisionInput!) { answerDecision(id: $id, input: $input) { id } }`,
        { id: theirs.id, input: { answer: 'Not yet' } },
      );
      expect(theirsAnswered.errors).toBeUndefined();

      const answer = (token: string, input: Record<string, unknown>) =>
        run<{ answerDecision: DecisionData }>(
          token,
          `mutation Op($id: ID!, $input: AnswerDecisionInput!) { answerDecision(id: $id, input: $input) { ${fields} } }`,
          { id: decision.id, input },
        );
      expect((await answer(authToken, { chosenOption: 'A' })).errors?.[0]?.extensions?.code).toBe(
        'FORBIDDEN',
      );
      expect((await answer(otherToken, {})).errors?.[0]?.message).toBe(
        'Choose an option, or set noneOfTheOptions and give an answer',
      );
      // Words alone don't say which option they mean.
      expect((await answer(otherToken, { answer: 'Probably' })).errors?.[0]?.message).toBe(
        'Choose the option your answer means, or set noneOfTheOptions if none fits',
      );
      expect((await answer(otherToken, { noneOfTheOptions: true })).errors?.[0]?.message).toBe(
        'Say in the answer why none of the options fits',
      );
      expect(
        (await answer(otherToken, { chosenOption: 'A', noneOfTheOptions: true, answer: 'x' }))
          .errors?.[0]?.message,
      ).toBe('Choose an option or set noneOfTheOptions, not both');
      expect((await answer(otherToken, { chosenOption: 'C' })).errors?.[0]?.message).toBe(
        'chosenOption must be one of the option keys: A, B',
      );
      const stage = async (token: string, targetType: string, targetId: string) => {
        const ticket = await run<{
          prepareAttachmentUpload: { uploadId: string; uploadUrl: string };
        }>(
          token,
          `mutation Op($targetType:String!,$targetId:ID!){prepareAttachmentUpload(targetType:$targetType,targetId:$targetId,filename:"sample.png",mimeType:"image/png",byteSize:8){uploadId uploadUrl}}`,
          { targetType, targetId },
        );
        const { uploadId, uploadUrl } = ticket.data!.prepareAttachmentUpload;
        expect(
          (
            await fetch(uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': 'image/png' },
              body: Buffer.from('iVBORw0KGgo=', 'base64'),
            })
          ).ok,
        ).toBe(true);
        return [uploadId];
      };
      const batch = {
        taskId: task.id,
        task: await stage(authToken, 'TASK', task.id),
        comment: await stage(authToken, 'TASK_COMMENT', task.id),
      };
      const submit = () =>
        run(
          authToken,
          `mutation Op($taskId:ID!,$task:[ID!]!,$comment:[ID!]!){
       attachUploadedImages(taskId:$taskId,uploadIds:$task){attachments{id byteSize}}
       addComment(input:{taskId:$taskId,body:"See screenshot",uploadIds:$comment}){id images{id byteSize}}
      }`,
          batch,
        );
      const uploaded = await submit();
      expect(uploaded.data).toMatchObject({
        attachUploadedImages: { attachments: [{ byteSize: 8 }] },
        addComment: { images: [{ byteSize: 8 }] },
      });
      expect((await submit()).data).toEqual(uploaded.data);
      const version = async () =>
        (
          await run<{ decision: { updatedAt: string } }>(
            otherToken,
            `query Op($id:ID!){decision(id:$id){updatedAt}}`,
            { id: decision.id },
          )
        ).data!.decision.updatedAt;
      const ifUpdatedAt = await version();
      const uploadIds = await stage(otherToken, 'DECISION_ANSWER', decision.id);
      expect((await update({ background: 'Changed during upload' })).errors).toBeUndefined();
      expect(
        (await answer(otherToken, { chosenOption: 'a', uploadIds, ifUpdatedAt })).errors?.[0]
          ?.message,
      ).toContain('decision changed');
      const answered = await answer(otherToken, {
        chosenOption: 'a',
        answer: 'Ship it',
        ifUpdatedAt: await version(),
        uploadIds,
      });
      expect(answered.data!.answerDecision).toMatchObject({
        status: 'ANSWERED',
        chosenOption: 'A',
        answer: 'Ship it',
        answeredBy: { id: otherId },
      });
      expect(answered.data!.answerDecision.answeredAt).not.toBeNull();
      expect(await mine(otherToken)).not.toContain(decision.id);
      // Answered decisions come newest answer first, though D1 was filed first.
      const answeredIds = await mine(otherToken, 'ANSWERED');
      expect(answeredIds.indexOf(decision.id)).toBe(0);
      expect(answeredIds).toContain(theirs.id);
      expect((await update({ question: 'Too late' })).errors?.[0]?.message).toBe(
        'Only an open decision can be changed; this one is ANSWERED',
      );
      expect((await answer(otherToken, { chosenOption: 'B' })).errors?.[0]?.message).toBe(
        'Only an open decision can be answered; this one is ANSWERED',
      );

      // Only the member who filed it acknowledges the answer, once.
      const ackFields = 'acknowledgedAt acknowledgedBy { id }';
      const acknowledge = (token: string, id: string) =>
        run<{ acknowledgeDecision: { acknowledgedAt: string; acknowledgedBy: { id: string } } }>(
          token,
          `mutation Op($id: ID!) { acknowledgeDecision(id: $id) { ${ackFields} } }`,
          { id },
        );
      const acknowledged = async (value: boolean) =>
        (
          await run<{ decisions: Array<{ id: string }> }>(
            authToken,
            `query Op($w: ID!, $filter: DecisionFilter) { decisions(workspaceId: $w, status: null, filter: $filter) { id } }`,
            { w: roomId, filter: { acknowledged: value } },
          )
        ).data!.decisions.map((d) => d.id);
      expect(await acknowledged(false)).toContain(decision.id);
      expect((await acknowledge(otherToken, decision.id)).errors?.[0]?.extensions?.code).toBe(
        'FORBIDDEN',
      );
      expect((await acknowledge(authToken, theirs.id)).errors?.[0]?.extensions?.code).toBe(
        'FORBIDDEN',
      );
      const firstAck = (await acknowledge(authToken, decision.id)).data!.acknowledgeDecision;
      expect(firstAck.acknowledgedBy).toEqual({ id: meId });
      expect(
        (await acknowledge(authToken, decision.id)).data!.acknowledgeDecision.acknowledgedAt,
      ).toBe(firstAck.acknowledgedAt);
      expect(await acknowledged(false)).not.toContain(decision.id);
      expect(await acknowledged(true)).toEqual([decision.id]);

      // Reopening clears the answer and its acknowledgement, and keeps the
      // answer as an earlier answer and in the activity.
      const historyFields = `${fields} ${ackFields} images { byteSize } earlierAnswers { images { byteSize }
        chosenOption chosenOptionTitle answer noneOfTheOptions answeredBy { id } answeredAt
        reopenedBy { id } }`;
      const reopen = (id: string) =>
        run<{
          reopenDecision: DecisionData & {
            acknowledgedAt: string | null;
            earlierAnswers: Array<Record<string, unknown>>;
          };
        }>(authToken, `mutation Op($id: ID!) { reopenDecision(id: $id) { ${historyFields} } }`, {
          id,
        });
      const undo = (token: string, answeredAt: string, allowAcknowledged = false) =>
        run<{ reopenDecision: DecisionData & { earlierAnswers: Array<Record<string, unknown>> } }>(
          token,
          `mutation Op($id: ID!, $undo: UndoDecisionInput!) { reopenDecision(id: $id, undo: $undo) { ${historyFields} } }`,
          { id: decision.id, undo: { answeredAt, allowAcknowledged } },
        );
      const answerVersion = answered.data!.answerDecision.answeredAt!;
      const reopened = await undo(otherToken, answerVersion, true);
      expect(reopened.data!.reopenDecision).toMatchObject({
        images: [],

        status: 'OPEN',
        chosenOption: null,
        answer: null,
        answeredBy: null,
        answeredAt: null,
        acknowledgedAt: null,
        earlierAnswers: [
          {
            chosenOption: 'A',
            chosenOptionTitle: expect.any(String),
            images: [{ byteSize: 8 }],
            answer: 'Ship it',
            noneOfTheOptions: false,
            answeredBy: { id: otherId },
            answeredAt: answered.data!.answerDecision.answeredAt,
            reopenedBy: { id: otherId },
          },
        ],
      });
      expect((await acknowledge(authToken, decision.id)).errors?.[0]?.message).toBe(
        'Only an answered decision can be acknowledged; this one is OPEN',
      );
      // A second answer, saying none of the options fits, joins the history newest first.
      const none = await answer(otherToken, { noneOfTheOptions: true, answer: 'Neither, wait' });
      expect(none.data!.answerDecision).toMatchObject({
        chosenOption: null,
        answer: 'Neither, wait',
      });
      const reopenedAgain = (await reopen(decision.id)).data!.reopenDecision;
      expect(reopenedAgain.earlierAnswers.map((a) => [a.chosenOption, a.noneOfTheOptions])).toEqual(
        [
          [null, true],
          ['A', false],
        ],
      );
      // Audit events are written after the response, so wait for the last one.
      await expect
        .poll(async () => {
          const res = await run<{
            decision: {
              activity: { edges: Array<{ node: { changes: Array<{ field: string }> } }> };
            };
          }>(
            authToken,
            `query Op($id: ID!) { decision(id: $id) { activity { edges { node { changes { field oldValue } } } } } }`,
            { id: decision.id },
          );
          return res.data!.decision.activity.edges.flatMap((e) => e.node.changes);
        })
        .toContainEqual({ field: 'answer', oldValue: 'Ship it' });

      const cancelled = await run<{ cancelDecision: DecisionData }>(
        authToken,
        `mutation Op($id: ID!) { cancelDecision(id: $id) { status } }`,
        { id: decision.id },
      );
      expect(cancelled.data!.cancelDecision.status).toBe('CANCELLED');
      expect(await mine(otherToken)).not.toContain(decision.id);

      // Someone outside the workspace can't see it, by either ID.
      const outsider = await run(
        authToken,
        `mutation Op($id: ID!, $userId: ID!) { removeMember(workspaceId: $id, userId: $userId) }`,
        { id: roomId, userId: otherId },
      );
      expect(outsider.errors).toBeUndefined();
      for (const id of [decision.id, 'DECISION-ROOM-D1']) {
        const hidden = await run(otherToken, `query Op($id: ID!) { decision(id: $id) { id } }`, {
          id,
        });
        expect(hidden.errors?.[0]?.message).toBe('Decision not found');
      }
      // A number too big for the column is simply not found.
      const huge = await run(authToken, `query Op($id: ID!) { decision(id: $id) { id } }`, {
        id: 'DECISION-ROOM-D99999999999',
      });
      expect(huge.errors?.[0]?.message).toBe('Decision not found');
      expect(await mine(otherToken, 'CANCELLED')).not.toContain(decision.id);
    } finally {
      await run(authToken, `mutation Op($id: ID!) { deleteWorkspace(id: $id) }`, { id: roomId });
    }
  });

  it('filters and pages decision lists', async () => {
    type Result<T> = { data?: T; errors?: Array<{ message: string }> };
    const run = async <T>(query: string, variables: Record<string, unknown> = {}) =>
      (await gql(query, authToken, { operationName: 'Op', variables })).body as Result<T>;
    const ws = await run<{ createWorkspace: { id: string } }>(
      `mutation Op($input: CreateWorkspaceInput!) { createWorkspace(input: $input) { id } }`,
      { input: { name: 'Decision filters', slug: 'decision-filters' } },
    );
    const roomId = ws.data!.createWorkspace.id;
    try {
      const me = (await run<{ me: { id: string; name: string } }>(`query Op { me { id name } }`))
        .data!.me;
      const task = (
        await run<{ createTask: { id: string; displayId: string } }>(
          `mutation Op($input: CreateTaskInput!) { createTask(input: $input) { id displayId } }`,
          { input: { workspaceId: roomId, title: 'Waits' } },
        )
      ).data!.createTask;
      const create = async (input: Record<string, unknown>) =>
        (
          await run<{ createDecision: { id: string } }>(
            `mutation Op($input: CreateDecisionInput!) { createDecision(input: $input) { id } }`,
            { input: { workspaceId: roomId, deciderId: me.id, question: 'Which?', ...input } },
          )
        ).data!.createDecision.id;
      const answer = async (id: string) =>
        (
          await run<{ answerDecision: { answeredAt: string } }>(
            `mutation Op($id: ID!) { answerDecision(id: $id, input: { answer: "Yes" }) { answeredAt } }`,
            { id },
          )
        ).data!.answerDecision.answeredAt;

      const d1 = await create({
        askerType: 'AGENT',
        askerName: 'Pillar loop',
        blockedTaskIds: [task.id],
      });
      const d2 = await create({ askerType: 'BOT', askerName: 'Other bot' });
      const d3 = await create({});
      const firstAnswer = await answer(d1);
      await answer(d2);

      const list = async (args: Record<string, unknown>) => {
        const result = await run<{ decisions: Array<{ id: string }> }>(
          `query Op($w: ID!, $status: DecisionStatus, $first: Int, $after: ID, $filter: DecisionFilter) {
            decisions(workspaceId: $w, status: $status, first: $first, after: $after, filter: $filter) { id }
          }`,
          { w: roomId, ...args },
        );
        return result.errors ? result.errors[0].message : result.data!.decisions.map((d) => d.id);
      };
      expect(await list({ filter: { askerName: 'pillar LOOP' } })).toEqual([d1]);
      expect(await list({ filter: { askerName: me.name } })).toEqual([d3]);
      expect(await list({ filter: { blockedTaskId: task.id } })).toEqual([d1]);
      expect(await list({ filter: { blockedTaskId: task.displayId.toLowerCase() } })).toEqual([d1]);
      expect(await list({ filter: { deciderId: me.id } })).toEqual([d3, d2, d1]);
      expect(
        await list({
          status: 'ANSWERED',
          filter: { askerName: 'Other bot', answeredSince: firstAnswer },
        }),
      ).toEqual([d2]);
      expect(await list({ status: 'ANSWERED', filter: { answeredSince: firstAnswer } })).toEqual([
        d2,
      ]);

      // One at a time, each page starting after the last ID of the one before.
      const pages: string[] = [];
      let after: string | undefined;
      for (;;) {
        const page = await list({ first: 1, after });
        if (typeof page === 'string' || page.length === 0) break;
        pages.push(...page);
        after = page[0];
      }
      expect(pages).toEqual([d3, d2, d1]);
      expect(await list({ after: 'not-a-decision' })).toBe(
        '`after` is not a decision this list can page from',
      );
      // A cursor keeps working after its decision leaves the list (d2 was answered).
      expect(await list({ status: 'OPEN', after: d2 })).toEqual([]);
      expect(await list({ status: null, after: d2 })).toEqual([d1]);
      expect(await list({ status: 'ANSWERED', after: d2 })).toEqual([d1]);
      // An open decision has no place in the answered order.
      expect(await list({ status: 'ANSWERED', after: d3 })).toBe(
        '`after` is not a decision this list can page from',
      );

      const mine = await run<{ myDecisions: Array<{ id: string }> }>(
        `query Op($filter: DecisionFilter) { myDecisions(status: ANSWERED, filter: $filter) { id } }`,
        { filter: { askerName: 'Pillar loop' } },
      );
      expect(mine.data!.myDecisions.map((d) => d.id)).toEqual([d1]);

      // A myDecisions cursor still pages after its decision goes to another decider.
      const added = await run<{ addMember: { invitation?: { id: string } } }>(
        `mutation Op($input: AddMemberInput!) {
          addMember(input: $input) { ... on InvitationCreated { invitation { id } } }
        }`,
        { input: { workspaceId: roomId, email: 'other@orca.local', role: 'MEMBER' } },
      );
      const otherToken = await loginAs('other@orca.local');
      if (added.data!.addMember.invitation) {
        await gql(`mutation Op($id: ID!) { acceptInvitation(id: $id) { id } }`, otherToken, {
          operationName: 'Op',
          variables: { id: added.data!.addMember.invitation.id },
        });
      }
      const otherId = (
        (await gql(`query Op { me { id } }`, otherToken, { operationName: 'Op' })).body as {
          data: { me: { id: string } };
        }
      ).data.me.id;
      await run(
        `mutation Op($id: ID!, $input: UpdateDecisionInput!) { updateDecision(id: $id, input: $input) { id } }`,
        {
          id: d3,
          input: { deciderId: otherId },
        },
      );
      const afterHandOff = await run<{ myDecisions: Array<{ id: string }> }>(
        `query Op($after: ID) { myDecisions(status: null, after: $after) { id } }`,
        { after: d3 },
      );
      expect(afterHandOff.errors).toBeUndefined();
      expect(afterHandOff.data!.myDecisions.map((d) => d.id)).toEqual(
        expect.arrayContaining([d2, d1]),
      );

      const byIds = await run<{ decisionsByIds: Array<{ id: string; status: string } | null> }>(
        `query Op($ids: [ID!]!) { decisionsByIds(ids: $ids) { id status } }`,
        { ids: [d3, 'not-a-decision', d1] },
      );
      expect(byIds.errors).toBeUndefined();
      expect(byIds.data!.decisionsByIds).toEqual([
        { id: d3, status: 'OPEN' },
        null,
        { id: d1, status: 'ANSWERED' },
      ]);
      const tooMany = await run(`query Op($ids: [ID!]!) { decisionsByIds(ids: $ids) { id } }`, {
        ids: Array.from({ length: 51 }, () => d1),
      });
      expect(tooMany.errors?.[0].message).toBe('Ask for at most 50 decisions at once');
    } finally {
      await run(`mutation Op($id: ID!) { deleteWorkspace(id: $id) }`, { id: roomId });
    }
  });

  it('records a pull request link apart from updatedAt, so ifUpdatedAt still holds', async () => {
    type Result<T> = { data?: T; errors?: Array<{ message: string }> };
    const run = async <T>(query: string, variables: Record<string, unknown> = {}) =>
      (await gql(query, authToken, { operationName: 'Op', variables })).body as Result<T>;
    const roomId = (
      await run<{ createWorkspace: { id: string } }>(
        `mutation Op($input: CreateWorkspaceInput!) { createWorkspace(input: $input) { id } }`,
        { input: { name: 'PR link times', slug: 'pr-link-times' } },
      )
    ).data!.createWorkspace.id;
    const prisma = createPrismaClient();
    try {
      const task = (
        await run<{ createTask: { id: string; updatedAt: string } }>(
          `mutation Op($input: CreateTaskInput!) { createTask(input: $input) { id updatedAt } }`,
          { input: { workspaceId: roomId, title: 'Gets a PR' } },
        )
      ).data!.createTask;
      await markPullRequestsChanged(prisma, [task.id]);

      const read = await run<{ task: { updatedAt: string; pullRequestsChangedAt: string } }>(
        `query Op($id: ID!) { task(id: $id) { updatedAt pullRequestsChangedAt } }`,
        { id: task.id },
      );
      expect(read.data!.task.updatedAt).toBe(task.updatedAt);
      expect(Date.parse(read.data!.task.pullRequestsChangedAt)).toBeGreaterThanOrEqual(
        Date.parse(task.updatedAt),
      );
      const update = await run(
        `mutation Op($id: ID!, $input: UpdateTaskInput!) { updateTask(id: $id, input: $input) { id } }`,
        { id: task.id, input: { title: 'Still mine', ifUpdatedAt: task.updatedAt } },
      );
      expect(update.errors).toBeUndefined();
    } finally {
      await prisma.$disconnect();
      await run(`mutation Op($id: ID!) { deleteWorkspace(id: $id) }`, { id: roomId });
    }
  });

  it('emails the decider of a decision, in one batch, once, with retries', async () => {
    type Result<T> = { data?: T; errors?: Array<{ message: string }> };
    const run = async <T>(token: string, query: string, variables: Record<string, unknown> = {}) =>
      (await gql(query, token, { operationName: 'Op', variables })).body as Result<T>;
    const slug = 'decision-mail';
    const roomId = (
      await run<{ createWorkspace: { id: string } }>(
        authToken,
        `mutation Op($input: CreateWorkspaceInput!) { createWorkspace(input: $input) { id } }`,
        { input: { name: 'Decision mail', slug } },
      )
    ).data!.createWorkspace.id;
    const prisma = createPrismaClient();
    const sent: EmailMessage[] = [];
    setMailer({ send: async (email) => void sent.push(email) });
    try {
      const added = await run<{ addMember: { invitation?: { id: string } } }>(
        authToken,
        `mutation Op($input: AddMemberInput!) {
          addMember(input: $input) {
            ... on MemberAdded { member { id } }
            ... on InvitationCreated { invitation { id } }
          }
        }`,
        { input: { workspaceId: roomId, email: 'other@orca.local', role: 'MEMBER' } },
      );
      const otherToken = await loginAs('other@orca.local');
      if (added.data!.addMember.invitation) {
        await run(otherToken, `mutation Op($id: ID!) { acceptInvitation(id: $id) { id } }`, {
          id: added.data!.addMember.invitation.id,
        });
      }
      const meId = (await run<{ me: { id: string } }>(authToken, `query Op { me { id } }`)).data!.me
        .id;
      const otherId = (await run<{ me: { id: string } }>(otherToken, `query Op { me { id } }`))
        .data!.me.id;
      const users = [meId, otherId];
      await prisma.notificationEmail.deleteMany({ where: { userId: { in: users } } });

      // The resolvers run here, not in the server process, so they use this test's mailer.
      const as = (userId: string, viaAgent = false) => ({
        prisma,
        pubsub,
        loaders: createLoaders(prisma),
        userId,
        viaAgent,
      });
      const M = decisionResolvers.Mutation;
      const file = (userId: string, deciderId: string, viaAgent = false) =>
        M.createDecision(
          {} as never,
          { input: { workspaceId: roomId, question: 'Ship it?', deciderId } },
          as(userId, viaAgent) as never,
        );
      const queued = async () =>
        (
          await prisma.notificationEmail.findMany({
            where: { userId: { in: users } },
            orderBy: { createdAt: 'asc' },
          })
        ).map((row) => ({ userId: row.userId, decisionId: row.decisionId }));

      // Filed for someone else: queued. Filed for yourself in the app: not. By an agent: queued.
      const forOther = await file(meId, otherId);
      await file(meId, meId);
      const byAgent = await file(meId, meId, true);
      expect(await queued()).toEqual([
        { userId: otherId, decisionId: forOther.id },
        { userId: meId, decisionId: byAgent.id },
      ]);

      // Handed to someone else: queued for them.
      await M.updateDecision(
        {} as never,
        { id: forOther.id, input: { deciderId: meId } },
        as(otherId) as never,
      );
      // Answered and reopened by an agent: queued again.
      await M.answerDecision(
        {} as never,
        { id: byAgent.id, input: { answer: 'Yes' } },
        as(meId) as never,
      );
      await M.reopenDecision({} as never, { id: byAgent.id }, as(meId, true) as never);
      expect((await queued()).slice(2)).toEqual([
        { userId: meId, decisionId: forOther.id },
        { userId: meId, decisionId: byAgent.id },
      ]);

      const start = Date.now();
      const at = (ms: number) => ({ now: new Date(start + ms) });
      const mailer = { send: async (email: EmailMessage) => void sent.push(email) };

      // Within two quiet minutes nothing goes out.
      expect(await sendDueNotificationEmails(prisma, mailer, at(60_000))).toBe(0);

      // A failed send puts the rows back to wait out a retry delay of a minute.
      const failing = {
        send: async () => {
          throw new Error('Resend refused the email: 500');
        },
      };
      const errors = console.error;
      console.error = () => {};
      try {
        expect(await sendDueNotificationEmails(prisma, failing, at(3 * 60_000))).toBe(0);
      } finally {
        console.error = errors;
      }
      expect(await sendDueNotificationEmails(prisma, mailer, at(3 * 60_000 + 30_000))).toBe(0);

      // After the delay, senders on several machines at once send each user one email.
      const machines = [prisma, createPrismaClient(), createPrismaClient()];
      try {
        const counts = await Promise.all(
          machines.map((machine) => sendDueNotificationEmails(machine, mailer, at(5 * 60_000))),
        );
        expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
      } finally {
        await Promise.all(machines.slice(1).map((machine) => machine.$disconnect()));
      }
      const display = async (id: string) =>
        `DECISION-MAIL-D${(await prisma.decision.findUniqueOrThrow({ where: { id } })).number}`;
      // The other user's row is for a decision since handed to me, so they get no email.
      expect(sent.map((email) => email.to)).toEqual(['test@orca.local']);
      expect(
        await prisma.notificationEmail.count({
          where: { userId: { in: users }, processedAt: null },
        }),
      ).toBe(0);
      const [mine] = sent;
      expect(mine!.subject).toBe('2 decisions waiting on you in Orca');
      expect(mine!.text).toContain(await display(forOther.id));
      expect(mine!.text).toContain(await display(byAgent.id));
    } finally {
      setMailer(null);
      await prisma.notificationEmail.deleteMany({ where: { decision: { workspaceId: roomId } } });
      await prisma.$disconnect();
      await run(authToken, `mutation Op($id: ID!) { deleteWorkspace(id: $id) }`, { id: roomId });
    }
  });

  describe('MCP tools over /mcp', () => {
    const callTool = async (name: string, args: Record<string, unknown>, token = authToken) => {
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      return res;
    };

    const text = async (res: Response) =>
      ((await res.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]
        .text;
    const call = async (name: string, args: Record<string, unknown>, token = authToken) =>
      JSON.parse(await text(await callTool(name, args, token)));

    it('serves tasks as the authenticated user and refuses outsiders', async () => {
      expect((await callTool('list_workspaces', {}, 'bad-token')).status).toBe(401);

      const createRes = await callTool('create_task', { workspaceId, title: 'Remote MCP task' });
      expect(createRes.status).toBe(200);
      const created = (await createRes.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      expect(created.result.isError).toBeUndefined();
      const task = JSON.parse(created.result.content[0].text) as { id: string; title: string };
      expect(task.title).toBe('Remote MCP task');

      const getRes = await callTool('get_task', { id: task.id });
      const fetched = (await getRes.json()) as { result: { content: Array<{ text: string }> } };
      expect(JSON.parse(fetched.result.content[0].text)).toMatchObject({
        id: task.id,
        title: 'Remote MCP task',
        isBlocked: false,
        blockingDecisions: [],
      });

      // A user outside the workspace must not be able to read the task
      const otherLogin = await gql(
        `mutation { login(email: "other@orca.local", password: "test-password") { token } }`,
      );
      const otherToken = (otherLogin.body.data as { login: { token: string } }).login.token;
      const otherRes = await callTool('get_task', { id: task.id }, otherToken);
      expect(otherRes.status).toBe(200);
      const denied = (await otherRes.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      expect(denied.result.isError).toBe(true);
      expect(denied.result.content[0].text).not.toContain('Remote MCP task');
    });

    const isBlocked = async (id: string) =>
      JSON.parse(await text(await callTool('get_task', { id, fields: ['isBlocked'] }))).isBlocked;

    async function linkPrerequisite(taskId: string) {
      const source = await call('create_task', { workspaceId, title: 'Prerequisite' });
      await callTool('link_tasks', {
        sourceTaskId: source.id,
        targetTaskId: taskId,
        type: 'BLOCKS',
      });
      return source;
    }

    it('tracks whether decisions and prerequisites block a task', async () => {
      const task = await call('create_task', { workspaceId, title: 'Blocked MCP task' });
      // get_task shows the decisions that hold the task up.
      const me = await gql(`{ me { id } }`, authToken);
      const myId = (me.body.data as { me: { id: string } }).me.id;
      const decisionRes = await callTool('create_decision', {
        workspaceId,
        question: 'Ship the remote MCP task?',
        title: 'Release approval',
        kind: 'APPROVE',
        askerName: 'integration test',
        deciderId: myId,
        blockedTaskIds: [task.id],
      });
      const decision = JSON.parse(
        ((await decisionRes.json()) as { result: { content: Array<{ text: string }> } }).result
          .content[0].text,
      ) as { id: string; displayId: string };
      const blocked = (await (await callTool('get_task', { id: task.id })).json()) as {
        result: { content: Array<{ text: string }> };
      };
      expect(JSON.parse(blocked.result.content[0].text).isBlocked).toBe(true);
      expect(JSON.parse(blocked.result.content[0].text).blockingDecisions).toEqual([
        {
          id: decision.id,
          displayId: decision.displayId,
          question: 'Ship the remote MCP task?',
          title: 'Release approval',
          kind: 'APPROVE',
          status: 'OPEN',
          decider: { id: myId, name: expect.any(String) },
        },
      ]);

      await callTool('cancel_decision', { id: decision.id });
      expect(await isBlocked(task.id)).toBe(false);
      await callTool('reopen_decision', { id: decision.id });
      expect(await isBlocked(task.id)).toBe(true);
      const source = await linkPrerequisite(task.id);
      expect(await isBlocked(source.id)).toBe(false);
      expect(await isBlocked(task.id)).toBe(true);
      // Cancelling the decision leaves the prerequisite in place.
      await callTool('cancel_decision', { id: decision.id });
      expect(await isBlocked(task.id)).toBe(true);
    });

    it.each([
      ['blocked task', ['DONE', 'CANCELLED', 'TODO']],
      ['prerequisite', ['DONE', 'TODO', 'CANCELLED']],
    ])('updates blocking when the %s changes status', async (updatedTask, statuses) => {
      const task = await call('create_task', { workspaceId, title: 'Blocked MCP task' });
      const source = await linkPrerequisite(task.id);
      expect(await isBlocked(task.id)).toBe(true);
      const id = updatedTask === 'blocked task' ? task.id : source.id;
      for (const status of statuses) {
        await callTool('update_task', { id, status });
        expect(await isBlocked(task.id)).toBe(status === 'TODO');
      }
    });

    it('returns changed fields for updates and only requested fields for reads', async () => {
      const task = await call('create_task', { workspaceId, title: 'Update MCP task' });
      const updated = JSON.parse(
        await text(
          await callTool('update_task', {
            id: task.id,
            status: 'IN_PROGRESS',
            descriptionAppend: 'Started.',
          }),
        ),
      ) as { displayId: string; updatedAt: string; descriptionLength: number };
      expect(Object.keys(updated).sort()).toEqual([
        'descriptionLength',
        'displayId',
        'id',
        'isExternal',
        'status',
        'updatedAt',
      ]);
      expect(updated.descriptionLength).toBeGreaterThanOrEqual('Started.'.length);
      expect(
        JSON.parse(await text(await callTool('get_task', { id: task.id, fields: ['status'] }))),
      ).toEqual({
        id: task.id,
        displayId: updated.displayId,
        isExternal: false,
        updatedAt: updated.updatedAt,
        status: 'IN_PROGRESS',
      });
    });

    it('manages project blockers and refuses cross-workspace access', async () => {
      const me = await gql(`{ me { id } }`, authToken);
      const myId = (me.body.data as { me: { id: string } }).me.id;
      const project = await call('create_project', { workspaceId, name: 'Remote MCP project' });
      const projectTask = await call('create_task', {
        workspaceId,
        projectId: project.id,
        title: 'Independent task',
      });
      const input = {
        workspaceId,
        question: 'Does the project wait?',
        askerName: 'integration test',
        deciderId: myId,
      };
      const older = await call('create_decision', {
        ...input,
        blockedProjectIds: [project.id, project.id],
      });
      expect(older.blockedProjects).toEqual([{ id: project.id, name: project.name }]);
      const newer = await call('create_decision', input);
      const outsiderToken = await loginAs('other@orca.local');
      const foreignWorkspace = (
        await gql(
          `mutation { createWorkspace(input: { name: "External project blockers", slug: "external-project-blockers" }) { id } }`,
          outsiderToken,
        )
      ).body.data as { createWorkspace: { id: string } };
      try {
        const foreign = await call(
          'create_project',
          {
            workspaceId: foreignWorkspace.createWorkspace.id,
            name: 'Another workspace',
          },
          outsiderToken,
        );
        const failure = await callTool('create_decision', {
          ...input,
          blockedProjectIds: [foreign.id],
        });
        expect(await text(failure)).toContain('not active in this workspace');
        const rejected = await callTool('update_decision', {
          id: newer.id,
          addBlockedProjectIds: [project.id, foreign.id],
        });
        expect(await text(rejected)).toContain('not active in this workspace');
        const add = await call('update_decision', {
          id: newer.id,
          addBlockedProjectIds: [project.id],
        });
        expect(add.blockedProjects).toEqual([{ id: project.id, name: project.name }]);
        const hidden = await callTool('get_decision', { id: newer.id }, outsiderToken);
        expect(await text(hidden)).toContain('not found');
        const listed = await call('list_decisions', { workspaceId, blockedProjectId: project.id });
        expect(listed.map(({ id }: { id: string }) => id)).toEqual([newer.id, older.id]);
        expect((await call('get_task', { id: projectTask.id })).isBlocked).toBe(false);
        await callTool('cancel_decision', { id: newer.id });
        const fetchedProject = await call('get_project', { id: project.id });
        expect(fetchedProject.blockingDecisions.map(({ id }: { id: string }) => id)).toEqual([
          older.id,
          newer.id,
        ]);
        const closed = await callTool('update_decision', {
          id: newer.id,
          removeBlockedProjectIds: [project.id],
        });
        expect(await text(closed)).toContain('Only an open decision can be changed');
        const remove = await call('update_decision', {
          id: older.id,
          removeBlockedProjectIds: [project.id],
        });
        expect(remove.blockedProjects).toEqual([]);
        expect((await call('get_task', { id: projectTask.id })).isBlocked).toBe(false);
      } finally {
        await gql(`mutation Op($id: ID!) { deleteWorkspace(id: $id) }`, outsiderToken, {
          operationName: 'Op',
          variables: { id: foreignWorkspace.createWorkspace.id },
        });
      }
    });
  });

  describe('MCP OAuth sign-in', () => {
    const base = `http://127.0.0.1:${TEST_PORT}`;
    const redirectUrl = 'http://localhost:33418/callback';

    /** In-memory provider, like the one an MCP client such as Claude Code keeps. */
    function createProvider() {
      const store: {
        client?: OAuthClientInformationMixed;
        tokens?: OAuthTokens;
        verifier?: string;
        authorizationUrl?: URL;
      } = {};
      const provider: OAuthClientProvider = {
        redirectUrl,
        clientMetadata: {
          client_name: 'Orca integration test',
          redirect_uris: [redirectUrl],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        },
        clientInformation: () => store.client,
        saveClientInformation: (info) => {
          store.client = info;
        },
        tokens: () => store.tokens,
        saveTokens: (tokens) => {
          store.tokens = tokens;
        },
        redirectToAuthorization: (url) => {
          store.authorizationUrl = url;
        },
        saveCodeVerifier: (verifier) => {
          store.verifier = verifier;
        },
        codeVerifier: () => store.verifier!,
      };
      return { provider, store };
    }

    /** Plays the user's browser: loads the sign-in page and submits it. */
    async function signInInBrowser(
      authorizationUrl: URL,
      email: string,
      password: string,
      action = 'allow',
    ) {
      const pageRes = await fetch(authorizationUrl);
      expect(pageRes.status).toBe(200);
      const html = await pageRes.text();
      expect(html).toContain('Allow an app on this computer to access Orca?');
      expect(html).toContain('The app calls itself <strong>Orca integration test</strong>');
      const sealed = /name="request" value="([^"]+)"/.exec(html)?.[1];
      expect(sealed).toBeDefined();

      return fetch(`${base}/oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ request: sealed!, email, password, action }),
        redirect: 'manual',
      });
    }

    async function connect(provider: OAuthClientProvider) {
      const client = new Client({ name: 'oauth-test', version: '1.0.0' });
      const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        authProvider: provider,
      });
      await client.connect(transport);
      return { client, transport };
    }

    it('signs in through discovery, registration, the browser page and PKCE', async () => {
      const { provider, store } = createProvider();

      // 1. First connect has no token: the SDK discovers metadata, registers,
      //    and asks the client to open the authorization URL.
      const first = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        authProvider: provider,
      });
      await expect(
        new Client({ name: 'oauth-test', version: '1.0.0' }).connect(first),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      expect(store.client?.client_id).toBeDefined();
      expect(store.authorizationUrl?.toString()).toContain(`${base}/oauth/authorize`);

      // 2. A wrong password re-renders the page instead of redirecting.
      const wrong = await signInInBrowser(store.authorizationUrl!, 'test@orca.local', 'nope');
      expect(wrong.status).toBe(401);
      expect(await wrong.text()).toContain('Incorrect email or password.');

      // 3. The right password redirects back with a code and the issuer.
      const ok = await signInInBrowser(store.authorizationUrl!, 'test@orca.local', 'test-password');
      expect(ok.status).toBe(302);
      const callback = new URL(ok.headers.get('location')!);
      expect(`${callback.origin}${callback.pathname}`).toBe(redirectUrl);
      expect(callback.searchParams.get('iss')).toBe(base);
      const code = callback.searchParams.get('code')!;

      // 4. The client exchanges the code and can now use the tools.
      await first.finishAuth(code);
      expect(store.tokens?.refresh_token).toBeDefined();
      const { client } = await connect(provider);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain('list_workspaces');
      const result = (await client.callTool({ name: 'list_workspaces', arguments: {} })) as {
        content: Array<{ text: string }>;
      };
      expect(JSON.parse(result.content[0].text)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: workspaceId })]),
      );
      await client.close();

      // 5. The code is single-use.
      const replay = await fetch(`${base}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: store.client!.client_id,
          redirect_uri: redirectUrl,
          code_verifier: store.verifier!,
        }),
      });
      expect(replay.status).toBe(400);
      expect(((await replay.json()) as { error: string }).error).toBe('invalid_grant');

      // 6. The access token is scoped to /mcp and cannot call /graphql.
      const { body } = await gql('{ me { id } }', store.tokens!.access_token);
      expect(body.errors).toBeDefined();
    });

    it('rotates refresh tokens', async () => {
      const { provider, store } = createProvider();
      const first = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        authProvider: provider,
      });
      await expect(
        new Client({ name: 'oauth-test', version: '1.0.0' }).connect(first),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      const ok = await signInInBrowser(store.authorizationUrl!, 'test@orca.local', 'test-password');
      await first.finishAuth(new URL(ok.headers.get('location')!).searchParams.get('code')!);

      const refresh = (refreshToken: string) =>
        fetch(`${base}/oauth/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            client_id: store.client!.client_id,
          }),
        });

      const original = store.tokens!.refresh_token!;
      const rotatedRes = await refresh(original);
      expect(rotatedRes.status).toBe(200);
      const rotated = (await rotatedRes.json()) as OAuthTokens;
      expect(rotated.refresh_token).not.toBe(original);
    });

    it('redirects with access_denied when the user cancels', async () => {
      const { provider, store } = createProvider();
      const first = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        authProvider: provider,
      });
      await expect(
        new Client({ name: 'oauth-test', version: '1.0.0' }).connect(first),
      ).rejects.toBeInstanceOf(UnauthorizedError);

      const res = await signInInBrowser(store.authorizationUrl!, '', '', 'deny');
      expect(res.status).toBe(302);
      expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('access_denied');
    });

    it('refuses unregistered redirect URIs without redirecting', async () => {
      const reg = await fetch(`${base}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: ['https://app.example/callback'] }),
      });
      expect(reg.status).toBe(201);
      const { client_id } = (await reg.json()) as { client_id: string };

      const url = new URL(`${base}/oauth/authorize`);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id,
        redirect_uri: 'https://evil.example/callback',
        code_challenge: 'x'.repeat(43),
        code_challenge_method: 'S256',
      }).toString();
      const res = await fetch(url, { redirect: 'manual' });
      expect(res.status).toBe(400);
      expect(res.headers.get('location')).toBeNull();
    });

    it('rejects registrations with non-HTTPS redirect URIs', async () => {
      const reg = await fetch(`${base}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: ['http://app.example/callback'] }),
      });
      expect(reg.status).toBe(400);
      expect(((await reg.json()) as { error: string }).error).toBe('invalid_redirect_uri');
    });
  });

  describe('MCP OAuth flow details', () => {
    const base = `http://127.0.0.1:${TEST_PORT}`;
    const prisma = createPrismaClient();

    afterAll(async () => {
      await prisma.$disconnect();
    });

    function pkce() {
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      return { verifier, challenge };
    }

    async function register(redirectUri: string, name = 'Flow test') {
      const res = await fetch(`${base}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_name: name, redirect_uris: [redirectUri] }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { client_id: string }).client_id;
    }

    function authorizeUrl(clientId: string, redirectUri: string, challenge: string) {
      const url = new URL(`${base}/oauth/authorize`);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'st',
        resource: `${base}/mcp`,
      }).toString();
      return url;
    }

    /** Runs the sign-in with fetch and returns the code from the redirect. */
    async function getCode(clientId: string, redirectUri: string, challenge: string) {
      const html = await (await fetch(authorizeUrl(clientId, redirectUri, challenge))).text();
      const sealed = /name="request" value="([^"]+)"/.exec(html)![1];
      const res = await fetch(`${base}/oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          request: sealed,
          email: 'test@orca.local',
          password: 'test-password',
          action: 'allow',
        }),
        redirect: 'manual',
      });
      const location = new URL(res.headers.get('location')!);
      expect(location.searchParams.get('state')).toBe('st');
      return location.searchParams.get('code')!;
    }

    async function tokenRequest(params: Record<string, string>) {
      const res = await fetch(`${base}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
      });
      return { status: res.status, body: (await res.json()) as Record<string, string> };
    }

    async function signIn(redirectUri = 'https://app.example/callback') {
      const clientId = await register(redirectUri);
      const { verifier, challenge } = pkce();
      const code = await getCode(clientId, redirectUri, challenge);
      const { status, body } = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      });
      expect(status).toBe(200);
      return { clientId, tokens: body };
    }

    it.each([
      ['a wrong code_verifier', { code_verifier: 'z'.repeat(43) }, 'invalid_grant'],
      ['a different redirect_uri', { redirect_uri: 'https://app.example/other' }, 'invalid_grant'],
      ['another client_id', { client_id: 'not-the-client' }, 'invalid_grant'],
      ['a different resource', { resource: 'https://other.example/mcp' }, 'invalid_target'],
    ])('rejects a code exchanged with %s', async (_label, override, error) => {
      const redirectUri = 'https://app.example/callback';
      const clientId = await register(redirectUri);
      const { verifier, challenge } = pkce();
      const code = await getCode(clientId, redirectUri, challenge);
      const { status, body } = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        ...override,
      });
      expect(status).toBe(400);
      expect(body.error).toBe(error);
    });

    it('rejects an expired code', async () => {
      const redirectUri = 'https://app.example/callback';
      const clientId = await register(redirectUri);
      const { verifier, challenge } = pkce();
      const code = await getCode(clientId, redirectUri, challenge);
      await prisma.oAuthAuthorizationCode.updateMany({
        where: { clientId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const { status, body } = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      });
      expect(status).toBe(400);
      expect(body.error).toBe('invalid_grant');
    });

    it('accepts a loopback redirect on a different port than registered', async () => {
      const clientId = await register('http://localhost:33418/callback');
      const redirectUri = 'http://localhost:40123/callback';
      const { verifier, challenge } = pkce();
      const code = await getCode(clientId, redirectUri, challenge);
      const { status } = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      });
      expect(status).toBe(200);
    });

    // Fresh token families repeat the race of a refresh landing during another's rotation.
    it.each([1, 2, 3, 4, 5])(
      'lets concurrent refreshes with one token all succeed (round %i)',
      async () => {
        const { clientId, tokens } = await signIn();
        const refresh = (refreshToken: string) =>
          tokenRequest({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            client_id: clientId,
          });
        const results = await Promise.all([1, 2, 3].map(() => refresh(tokens.refresh_token)));
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);

        // Every new token still works: the race did not revoke the family.
        for (const next of results) {
          expect((await refresh(next.body.refresh_token)).status).toBe(200);
        }
      },
    );

    it('revokes the family when a rotated token is reused after the grace period', async () => {
      const { clientId, tokens } = await signIn();
      const rotated = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      });
      expect(rotated.status).toBe(200);

      await prisma.oAuthRefreshToken.updateMany({
        where: { clientId, rotatedAt: { not: null } },
        data: { rotatedAt: new Date(Date.now() - 60_000) },
      });

      const reuse = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      });
      expect(reuse.status).toBe(400);
      const next = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: rotated.body.refresh_token,
        client_id: clientId,
      });
      expect(next.status).toBe(400);
    });

    it('keeps the family expiry when refreshing', async () => {
      const { clientId, tokens } = await signIn();
      const [first] = await prisma.oAuthRefreshToken.findMany({ where: { clientId } });
      await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      });
      const all = await prisma.oAuthRefreshToken.findMany({ where: { clientId } });
      expect(all).toHaveLength(2);
      expect(new Set(all.map((t) => t.expiresAt.getTime()))).toEqual(
        new Set([first.expiresAt.getTime()]),
      );
    });

    it('rejects OAuth access tokens on the GraphQL WebSocket', async () => {
      const { tokens } = await signIn();
      const connect = (token: string) =>
        new Promise<string>((resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/graphql`, 'graphql-transport-ws');
          ws.onopen = () =>
            ws.send(JSON.stringify({ type: 'connection_init', payload: { token } }));
          ws.onmessage = (event) => {
            resolve(JSON.parse(String(event.data)).type);
            ws.close();
          };
          ws.onclose = (event) => resolve(`closed:${event.code}`);
        });

      expect(await connect(authToken)).toBe('connection_ack');
      expect(await connect(tokens.access_token)).toBe('closed:4403');
    });

    it('allows the redirect origin in the sign-in page CSP', async () => {
      const clientId = await register('https://app.example/callback');
      const res = await fetch(
        authorizeUrl(clientId, 'https://app.example/callback', 'c'.repeat(43)),
      );
      expect(res.headers.get('content-security-policy')).toContain(
        "form-action 'self' https://app.example",
      );
    });

    describe('in a real browser', () => {
      let browser: Browser | undefined;
      let callbackServer: Server | undefined;
      let callbackPort: number;
      let callbacks: URL[] = [];

      // A cold Chrome start on a CI runner can take well over vitest's 10s default.
      const BROWSER_START_TIMEOUT_MS = 60_000;

      beforeAll(async () => {
        const server = createServer((req, res) => {
          const url = new URL(req.url!, 'http://localhost');
          if (url.pathname === '/callback') callbacks.push(url);
          res.end('ok');
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        callbackServer = server;
        const addr = server.address();
        callbackPort = typeof addr === 'object' && addr ? addr.port : 0;

        try {
          browser = await chromium.launch({
            ...(process.env.CHROME_PATH
              ? { executablePath: process.env.CHROME_PATH }
              : { channel: 'chrome' }),
            timeout: BROWSER_START_TIMEOUT_MS,
          });
        } catch (err) {
          // CI must run this test; locally it is skipped when Chrome is missing.
          if (process.env.CI) throw err;
        }
      }, BROWSER_START_TIMEOUT_MS + 5_000);

      afterAll(async () => {
        await browser?.close();
        await new Promise<void>((r) => (callbackServer ? callbackServer.close(() => r()) : r()));
      });

      it.each(['allow', 'deny'])(
        'follows the redirect back to the client on %s',
        async (action) => {
          if (!browser) return;
          callbacks = [];
          const redirectUri = `http://localhost:${callbackPort}/callback`;
          const clientId = await register(redirectUri, 'Browser test');
          const { challenge } = pkce();

          const page = await browser.newPage();
          await page.goto(authorizeUrl(clientId, redirectUri, challenge).toString());
          if (action === 'allow') {
            await page.fill('#email', 'test@orca.local');
            await page.fill('#password', 'test-password');
            await page.click('button[value="allow"]');
          } else {
            await page.click('button[value="deny"]');
          }
          await page.waitForURL(/\/callback/);
          await page.close();

          expect(callbacks).toHaveLength(1);
          const params = callbacks[0].searchParams;
          expect(params.get('state')).toBe('st');
          if (action === 'allow') expect(params.get('code')).toBeTruthy();
          else expect(params.get('error')).toBe('access_denied');
        },
        30_000,
      );
    });
  });
});
