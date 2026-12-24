import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { prisma } from '../db/client.js';
import { signJwt } from '../auth/jwt.js';

const url = new URL(process.env.PUBLIC_URL!);
assert.equal(url.hostname, 'localhost');
assert.equal(new URL(process.env.DATABASE_URL!).hostname, 'localhost');
const suffix = crypto.randomUUID();
async function setup() {
  return prisma.$transaction(async (tx) => {
    const users = await Promise.all(
      ['a', 'b', 'outsider'].map((name) =>
        tx.user.create({
          data: { name, email: name + suffix + '@example.invalid', passwordHash: 'disabled' },
        }),
      ),
    );
    const ws = await tx.workspace.create({
      data: {
        name: 'Synthetic',
        slug: 'test' + suffix.slice(0, 8),
        createdById: users[0].id,
        memberships: { create: users.slice(0, 2).map((user) => ({ userId: user.id })) },
      },
    });
    const { id } = await tx.project.create({ data: { name: 'Synthetic', workspaceId: ws.id } });
    return { users, ws, id };
  });
}
const { users, ws, id } = await setup().catch(async (error) => {
  await prisma.$disconnect();
  throw error;
});
const clients: Client[] = [];
async function agent(i: number) {
  const user = users[i];
  const token = await signJwt({ sub: user.id, email: user.email });
  const client = new Client({ name: user.name, version: '1' });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  );
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  for (const tool of [
    'get_project_attachment',
    'prepare_attachment_upload',
    'finalize_attachment_upload',
    'get_attachment_download_url',
    'delete_attachment',
  ])
    assert(names.includes(tool));
  return async (name: string, args: Record<string, string | number | string[]>, deny = false) => {
    const result = await client.callTool({ name, arguments: args });
    const [part] = result.content as { type: string; text: string; data: string }[];
    if (deny) {
      assert(result.isError);
      return;
    }
    if (result.isError) throw new Error(part.text);
    return part.type === 'image' ? Buffer.from(part.data, 'base64') : JSON.parse(part.text);
  };
}
try {
  const [a, b, outsider] = await Promise.all([agent(0), agent(1), agent(2)]);
  assert.equal((await a('get_project', { id })).attachments.length, 0);
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const input = {
    targetType: 'PROJECT',
    targetId: id,
    filename: 'design.png',
    mimeType: 'image/png',
    byteSize: bytes.length,
  };
  await outsider('prepare_attachment_upload', input, true);
  const ticket = await a('prepare_attachment_upload', input);
  const finalize = { uploadId: ticket.uploadId };
  await a('finalize_attachment_upload', finalize, true);
  const put = (body: Buffer<ArrayBuffer>, type = 'image/png') =>
    fetch(ticket.uploadUrl, { method: 'PUT', headers: { 'Content-Type': type }, body });
  assert(!(await put(bytes, 'image/jpeg')).ok);
  assert(!(await put(bytes.subarray(1))).ok);
  assert((await put(Buffer.alloc(bytes.length))).ok);
  await a('finalize_attachment_upload', finalize, true);
  assert((await put(bytes)).ok);
  await b('finalize_attachment_upload', finalize, true);
  const [one, two] = await Promise.all([
    a('finalize_attachment_upload', finalize),
    a('finalize_attachment_upload', finalize),
  ]);
  assert.equal(one.id, two.id);
  assert(!(await put(Buffer.alloc(bytes.length))).ok);
  await a('update_project', {
    id,
    description: 'Primary design [selected](' + one.reference + ')',
  });
  const project = await b('get_project', { id });
  assert.equal(project.attachments.length, 1);
  assert(project.description.includes(project.attachments[0].reference));
  const args = { attachmentId: project.attachments[0].id };
  assert.deepEqual(await b('get_project_attachment', args), bytes);
  const { downloadUrl } = await b('get_attachment_download_url', args);
  const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
  assert.equal(hash(new Uint8Array(await (await fetch(downloadUrl)).arrayBuffer())), hash(bytes));
  await outsider('get_project_attachment', args, true);
  await outsider('get_attachment_download_url', args, true);
  assert.equal((await fetch(one.reference)).status, 401);
  const stage = async (targetType: string, targetId: string) => {
    const t = await a('prepare_attachment_upload', { ...input, targetType, targetId });
    assert(
      (await fetch(t.uploadUrl, { method: 'PUT', headers: t.requiredHeaders, body: bytes })).ok,
    );
    return t.uploadId as string;
  };
  const commentIds = await Promise.all([
    stage('PROJECT_COMMENT', id),
    stage('PROJECT_COMMENT', id),
  ]);
  await a('finalize_attachment_upload', { uploadId: commentIds[0] }, true);
  const comment = { projectId: id, body: 'Example', uploadIds: commentIds };
  const first = await a('add_comment', comment);
  assert.equal((await a('add_comment', comment)).id, first.id);
  await a('add_comment', { ...comment, body: 'Different message' }, true);
  assert.equal(await prisma.messageImage.count({ where: { workspaceId: ws.id } }), 2);
  const decision = await prisma.decision.create({
    data: {
      workspaceId: ws.id,
      createdById: users[0].id,
      deciderId: users[0].id,
      number: 1,
      question: 'Test?',
      askerType: 'PERSON',
    },
  });
  const { updatedAt } = await a('get_decision', { id: decision.id });
  const answerId = await stage('DECISION_ANSWER', decision.id);
  await a('answer_decision', {
    id: decision.id,
    answer: 'Yes',
    ifUpdatedAt: updatedAt,
    uploadIds: [answerId],
  });
  assert.equal(await prisma.messageImage.count({ where: { decisionId: decision.id } }), 1);
  const task = await prisma.task.create({
    data: { title: 'Example', workspaceId: ws.id, sequenceNumber: 1, displayId: ws.slug + '-1' },
  });
  const taskImage = await a('finalize_attachment_upload', {
    uploadId: await stage('TASK', task.id),
  });
  assert.equal(taskImage.targetId, task.id);

  const lost = await b('prepare_attachment_upload', input);
  assert(
    (await fetch(lost.uploadUrl, { method: 'PUT', headers: lost.requiredHeaders, body: bytes })).ok,
  );
  await prisma.workspaceMembership.deleteMany({
    where: { workspaceId: ws.id, userId: users[1].id },
  });
  await b('finalize_attachment_upload', { uploadId: lost.uploadId }, true);
  assert.equal((await fetch(downloadUrl)).status, 404);
  await a('delete_attachment', args);
  assert.equal((await fetch(downloadUrl)).status, 404);
  console.log('Verified private attachment round trip', hash(bytes));
} finally {
  await Promise.allSettled(clients.map((client) => client.close()));
  try {
    const where = { workspaceId: ws.id };
    await prisma.$transaction([
      prisma.attachmentUpload.deleteMany({ where }),
      prisma.task.deleteMany({ where }),
      prisma.decision.deleteMany({ where }),
      prisma.project.deleteMany({ where }),
      prisma.workspace.delete({ where: { id: ws.id } }),
      prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } }),
    ]);
  } finally {
    await prisma.$disconnect();
  }
}
