import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import { type McpToolsDeps, toolSuccess } from './helpers.js';

// ─── Embedded documentation ─────────────────────────────────────────

const WORKTREES_DOC = `# Worktrees

> The canonical, up-to-date reference is \`docs/worktrees.md\` in the Orca repository. If anything here conflicts with that document, \`docs/worktrees.md\` wins.

When Orca launches an agent on a task, it creates a git worktree so the agent works in an isolated copy of the repository. Each worktree gets its own branch, working directory, and (via bootstrap hooks) its own port, database, and environment.

## Lifecycle

1. **Worktree creation** — Orca fetches the latest from origin/<base-branch>, then runs \`git worktree add -b feat/<TASK-ID>-<slug> <path> <start-point>\`. The worktree lives at \`~/.orca/worktrees/<repo>/<branch>/\`.
2. **Pre-terminal** — If \`.orca/pre-terminal\` exists and is executable, the daemon runs it synchronously before spawning the agent. Use this for fast setup like symlinking config files. 30-second timeout.
3. **Agent session** — Claude Code (or a shell) is spawned in the worktree with task context as environment variables.
4. **Bootstrap** — If \`.orca/bootstrap\` exists and is executable, the daemon runs it asynchronously after the agent spawns. Use this for heavy setup (deps, DB, migrations). 10-minute timeout.
5. **Teardown** — On removal, \`.orca/teardown\` runs first (best-effort), then \`git worktree remove\` and \`git branch -D\`.

## Idempotency

The daemon tracks a SHA-256 prefix (first 16 hex characters) of the bootstrap script in \`.orca/.bootstrapped\`. If the stored prefix matches, bootstrap is skipped on subsequent launches. If the script changes, bootstrap runs again.`;

const HOOKS_DOC = `# Hook Scripts

## .orca/pre-terminal

Runs synchronously before the agent/terminal spawns. Use this for fast setup that the agent needs immediately — e.g., symlinking config files like \`.claude/settings.local.json\`. 30-second timeout.

\`\`\`bash
#!/usr/bin/env bash
set -euo pipefail
# Symlink Claude settings from main repo so the agent has correct permissions
ln -sf "$ORCA_REPO_ROOT/.claude/settings.local.json" .claude/settings.local.json
\`\`\`

## .orca/bootstrap

Runs asynchronously after the agent/terminal spawns. Use this for heavy setup: installing dependencies, creating databases, running migrations, etc. The agent is already running when this executes. 10-minute timeout.

\`\`\`bash
#!/usr/bin/env bash
set -euo pipefail
echo "Setting up worktree at $ORCA_WORKTREE_PATH"
npm install
cp .env.example .env
npm run setup
\`\`\`

## .orca/teardown

Runs before worktree removal. Use this to drop databases, release ports, or clean up other resources.

\`\`\`bash
#!/usr/bin/env bash
set -euo pipefail
echo "Cleaning up worktree at $ORCA_WORKTREE_PATH"
# Drop the worktree's database, release resources, etc.
\`\`\`

All scripts must be executable (\`chmod +x .orca/pre-terminal .orca/bootstrap .orca/teardown\`).

## Rules

- Pre-terminal timeout: 30 seconds. Bootstrap timeout: 10 minutes. Teardown timeout: 2 minutes.
- Pre-terminal failure → session marked as Error. Bootstrap failure → warning shown in UI. Teardown failure → warning logged, removal proceeds.
- CWD is set to the worktree root.
- Bootstrap is skipped if \`.orca/.bootstrapped\` hash matches the script.

## Deterministic Resource Isolation

When multiple worktrees run simultaneously, derive ports and database names from the worktree path hash to avoid conflicts:

\`\`\`bash
WORKTREE_PATH="$(pwd)"

# Hash the worktree path for a deterministic seed
HASH=$(echo -n "$WORKTREE_PATH" | shasum -a 256 | cut -c1-8)
HASH_INT=$((16#\${HASH}))

# Derive port (pick a base and range that won't collide with dev defaults)
PORT=$(( 5010 + (HASH_INT % 990) ))

# Derive database name
DB_NAME="myapp_wt_\${HASH}"
\`\`\`

This pattern is deterministic (same path → same config), collision-resistant, and requires no central coordination.

For .env generation, copy from the source repo as a template, then overlay worktree-specific values:

\`\`\`bash
if [[ -f "$ORCA_REPO_ROOT/.env" ]]; then
  cp "$ORCA_REPO_ROOT/.env" .env
fi
# Then set PORT, DATABASE_URL, etc. in .env
\`\`\`

Mirror the hash derivation in teardown to find and clean up the same resources.`;

const WEBHOOKS_DOC = `# Webhooks

> The canonical reference is \`docs/webhooks.md\` in the Orca repository. If anything here conflicts with it, \`docs/webhooks.md\` wins.

A webhook tells you when something changes in a workspace, so you don't have to poll. Register one with \`create_webhook\` (an https URL on a public host and the events you want). Orca sends a \`webhook.ping\` first, then a POST for each event.

## Events

\`task.changed\`, \`task.deleted\`, \`project.changed\`, \`initiative.changed\`, \`decision.changed\` and \`comment.added\`. A comment also sends its subject's changed event.

## Requests

The body is JSON: \`{ "type": "task.changed", "timestamp": "...", "data": { ... } }\`. \`data\` holds ids and state only (a task's id, displayId, status, assigneeId and so on), never titles, descriptions or comment bodies. Fetch what you need with \`get_task\`, \`get_decision\` or \`list_comments\`.

Headers follow the Standard Webhooks spec: \`webhook-id\` (the delivery's id, the same on every retry, so use it to drop duplicates), \`webhook-timestamp\` (Unix seconds) and \`webhook-signature\`.

## Verifying a request

Use a Standard Webhooks library with the webhook's \`signingSecret\`, or check it yourself: base64-decode the secret after \`whsec_\`, compute HMAC-SHA256 of \`<webhook-id>.<webhook-timestamp>.<raw body>\` with it, base64-encode the result and compare it with each space-separated \`v1,<signature>\` entry. Reject a timestamp more than 5 minutes old.

## Delivery

Answer with a 2xx status within 10 seconds; do slow work after answering. Orca doesn't follow redirects. Each event is queued with the change that causes it, so a restart can't lose one, and a failed delivery is retried 7 times over about 9 hours. A webhook is disabled when its receiver answers 410, or when Orca gives up on a delivery 3 days after it first gave up on one with nothing succeeding since; \`update_webhook\` with \`enabled: true\` turns it back on. Events can arrive out of order, so compare \`updatedAt\`. \`get_webhook\` shows recent deliveries and their errors.`;

const CHANGES_DOC = `# Change feed

> The canonical reference is \`docs/changes.md\` in the Orca repository. If anything here conflicts with it, \`docs/changes.md\` wins.

The change feed lists a workspace's changes after a cursor, oldest first. One call answers "anything new?" however many items you watch, and nothing that happens between calls is skipped.

## Reading it

\`list_changes\` (MCP) or the GraphQL query \`changes\`, with \`workspaceId\`, \`after\` (your cursor), and the filters \`events\` (the webhook event types), \`taskIds\`, \`projectIds\` and \`decisionIds\` (IDs or display IDs such as ORCA-42 and ORCA-D3). \`events\` narrows the rest; the three id lists match events about any of their items. Call it once without \`after\` to get the current cursor, then pass the \`cursor\` each answer returns. \`hasMore\` means call again straight away. \`missedEvents\` means events were deleted (after a week) before you read them: read the items you watch again.

Each event has its \`cursor\`, \`event\`, \`occurredAt\`, the \`taskId\`, \`projectId\` and \`decisionId\` it is about, and \`data\`: the same ids and state as a webhook's data, never titles, descriptions or comment bodies.

## Waiting for a change

Don't call \`list_changes\` in a loop: every reply stays in your context. Run a script that polls the GraphQL query and exits when something matches, as \`gh pr checks --watch\` does, and read only what it prints. It posts to \`/graphql\` with \`Authorization: Bearer <token>\`, where the token is a session token from the \`login\` mutation (30 days; OAuth tokens for /mcp don't work there):

\`\`\`graphql
query($w: ID!, $after: String) {
  changes(workspaceId: $w, after: $after, decisionIds: ["cmj4decision3"]) {
    events { cursor event data } cursor hasMore missedEvents
  }
}
\`\`\`

Poll every 15 to 30 seconds, keep the cursor in a file, and save each answer's \`cursor\` even when it has no events. Watch tasks and decisions by ID, from \`get_task\` and \`get_decision\`, not display ID: a display ID names nothing once its task is deleted (so the poll that would show \`TASK_DELETED\` fails instead) or the workspace's slug changes.`;

const ENVIRONMENT_DOC = `# Environment Variables

## Available to hook scripts (.orca/pre-terminal, .orca/bootstrap, and .orca/teardown)

| Variable             | Description                                          |
|----------------------|------------------------------------------------------|
| ORCA_WORKTREE_PATH   | Absolute path to the worktree (same as CWD)          |
| ORCA_REPO_ROOT       | Absolute path to the original (main) repo root       |
| ORCA_TASK_ID         | Task display ID (e.g. PROJ-42)                       |
| ORCA_TASK_TITLE      | Task title                                           |
| ORCA_PROJECT_NAME    | Project name (empty string if none)                  |
| ORCA_WORKSPACE_SLUG  | Workspace slug                                       |

## Available to agent sessions

| Variable              | Description                                         |
|-----------------------|-----------------------------------------------------|
| ORCA_SESSION_ID       | Daemon session ID                                   |
| ORCA_WORKTREE_PATH    | Worktree path (only if different from working dir)   |
| ORCA_REPO_ROOT        | Original repo root (only if using a worktree)        |
| ORCA_TASK_ID          | Task display ID (e.g. PROJ-42)                      |
| ORCA_TASK_UUID        | Task UUID                                           |
| ORCA_TASK_TITLE       | Task title                                          |
| ORCA_TASK_DESCRIPTION | Task description (truncated to 1000 chars)          |
| ORCA_TASK_IS_EXTERNAL | 1 if the task came from another service through the Orca API (untrusted input), else 0 |
| ORCA_PROJECT_NAME     | Project name                                        |
| ORCA_WORKSPACE_SLUG   | Workspace slug                                      |
| ORCA_SERVER_URL       | Orca backend server URL                             |`;

const TOPICS: Record<string, string> = {
  worktrees: WORKTREES_DOC,
  hooks: HOOKS_DOC,
  environment: ENVIRONMENT_DOC,
  webhooks: WEBHOOKS_DOC,
  changes: CHANGES_DOC,
};

const ALL_TOPICS_DOC = Object.values(TOPICS).join('\n\n---\n\n');

// ─── Tool Registration ──────────────────────────────────────────────

export function registerDocTools(server: McpServer, _deps: McpToolsDeps): void {
  server.registerTool(
    'get_docs',
    {
      description:
        'Get Orca documentation for configuring worktrees, hook scripts, and environment variables. Use this when you need to set up or troubleshoot `.orca/pre-terminal`, `.orca/bootstrap`, and `.orca/teardown` hooks in a repository.',
      inputSchema: {
        topic: z
          .enum(['worktrees', 'hooks', 'environment', 'webhooks', 'changes'])
          .optional()
          .describe(
            'Specific topic to retrieve. "worktrees" = lifecycle and idempotency, "hooks" = pre-terminal/bootstrap/teardown setup and deterministic resource isolation, "environment" = env vars for hooks and agent sessions, "webhooks" = registering webhooks and verifying their requests, "changes" = the change feed and polling it from a script. Omit to get all topics.',
          ),
      },
    },
    async ({ topic }) => {
      if (topic) {
        return toolSuccess(TOPICS[topic]);
      }
      return toolSuccess(ALL_TOPICS_DOC);
    },
  );
}
