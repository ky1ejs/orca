/**
 * Fills an empty local backend with the workspace the phone checks walk
 * through, then prints the session token to record with. See web/AGENTS.md,
 * "Phone checks".
 *
 *   ORCA_E2E_SEED_BACKEND=http://localhost:4000 INVITE_CODE=<backend's> bun e2e/phone/seed.ts
 */

const backend = process.env.ORCA_E2E_SEED_BACKEND ?? 'http://localhost:4000';
const inviteCode = process.env.INVITE_CODE;
if (!inviteCode) throw new Error('Set INVITE_CODE to the backend’s invite code.');

async function gql<T>(query: string, variables: object, token?: string): Promise<T> {
  const response = await fetch(`${backend}/graphql`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await response.json()) as { data: T; errors?: unknown };
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

const { register } = await gql<{ register: { token: string } }>(
  'mutation($i: RegisterInput!) { register(input: $i) { token } }',
  { i: { email: 'sam@example.com', name: 'Sam Rivera', password: 'phone-check-1', inviteCode } },
);
const token = register.token;
const run = <T>(query: string, variables: object) => gql<T>(query, variables, token);

const { createWorkspace: workspace } = await run<{ createWorkspace: { id: string } }>(
  'mutation($i: CreateWorkspaceInput!) { createWorkspace(input: $i) { id } }',
  { i: { name: 'Acme', slug: 'acme' } },
);
const { createInitiative: initiative } = await run<{ createInitiative: { id: string } }>(
  'mutation($i: CreateInitiativeInput!) { createInitiative(input: $i) { id } }',
  {
    i: {
      name: 'Relaunch the website',
      description: 'A faster site with a new design before the spring sale.',
      workspaceId: workspace.id,
    },
  },
);

const projectIds: string[] = [];
for (const [name, description, inInitiative] of [
  ['Checkout', 'Fewer steps from cart to paid.', true],
  ['Design system', 'Shared components for every page.', true],
  ['A project with a long name that has to wrap on a phone', 'Testing how names wrap.', true],
  ['Support inbox', 'Answer customers within a day.', false],
] as const) {
  const { createProject } = await run<{ createProject: { id: string } }>(
    'mutation($i: CreateProjectInput!) { createProject(input: $i) { id } }',
    {
      i: {
        name,
        description,
        workspaceId: workspace.id,
        ...(inInitiative ? { initiativeId: initiative.id } : {}),
      },
    },
  );
  projectIds.push(createProject.id);
}

const labelIds: string[] = [];
for (const [name, color] of [
  ['bug', '#ef4444'],
  ['customer', '#3b82f6'],
  ['design', '#a855f7'],
]) {
  const { createLabel } = await run<{ createLabel: { id: string } }>(
    'mutation($i: CreateLabelInput!) { createLabel(input: $i) { id } }',
    { i: { name, color, workspaceId: workspace.id } },
  );
  labelIds.push(createLabel.id);
}

// A description with a code block wider than a phone.
const description = [
  '## Why',
  'Customers drop off at this step.',
  '',
  '- First point',
  '- Second point with `inline code` and a [link](https://example.com)',
  '',
  '```ts',
  'const cart = await store.load(customerId, { includeSavedForLater: true, currency: "GBP" });',
  '```',
].join('\n');
const statuses = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'];
const priorities = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'];
const titles = [
  'Save the cart between visits',
  'Pay with a saved card',
  'Show delivery dates before checkout',
  'Build the button component',
  'Pick the type scale',
  'Write the colour tokens',
  'Reply to refund requests',
  'A task with a very long title that keeps going so we can see how it wraps on a narrow phone screen',
  'Tag messages by topic',
];
const { me } = await run<{ me: { id: string } }>('{ me { id } }', {});
// Assigned to Sam, so My Tasks has rows from more than one project.
const assignedToSam = new Set([0, 1, 4, 7]);
const taskIds: string[] = [];
for (const [index, title] of titles.entries()) {
  const { createTask } = await run<{ createTask: { id: string } }>(
    'mutation($i: CreateTaskInput!) { createTask(input: $i) { id } }',
    {
      i: {
        title,
        description,
        status: statuses[index % statuses.length],
        priority: priorities[index % priorities.length],
        projectId: projectIds[Math.floor(index / 3) % projectIds.length],
        workspaceId: workspace.id,
        labelIds: [labelIds[index % labelIds.length]],
        ...(assignedToSam.has(index) ? { assigneeId: me.id } : {}),
      },
    },
  );
  taskIds.push(createTask.id);
}

await run('mutation($i: CreateTaskInput!) { createTask(input: $i) { id } }', {
  i: {
    title: 'Add the cart table',
    workspaceId: workspace.id,
    parentId: taskIds[0],
    projectId: projectIds[0],
  },
});
for (const [source, target, type] of [
  [1, 0, 'BLOCKS'],
  [0, 3, 'RELATES_TO'],
] as const) {
  await run(
    'mutation($i: CreateTaskRelationshipInput!) { createTaskRelationship(input: $i) { id } }',
    { i: { sourceTaskId: taskIds[source], targetTaskId: taskIds[target], type } },
  );
}

for (const decision of [
  {
    question: 'Should saved carts expire after 30 days or be kept until the customer clears them?',
    background: 'Kept carts use storage, and old prices in them confuse customers.',
    options: [
      {
        title: 'Expire after 30 days',
        consequence: 'Less storage; returning customers lose items.',
      },
      { title: 'Keep until cleared', consequence: 'Prices are checked again at checkout.' },
    ],
    recommendedOption: 'B',
    recommendationReason: 'Customers come back to carts weeks later.',
    askerType: 'AGENT',
    askerName: 'Checkout loop',
    blockedTaskIds: [taskIds[0]],
  },
  { question: 'Which payment provider do we start with?' },
]) {
  await run('mutation($i: CreateDecisionInput!) { createDecision(input: $i) { id } }', {
    i: { workspaceId: workspace.id, deciderId: me.id, ...decision },
  });
}

console.log(token);
