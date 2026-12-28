import { randomUUID } from 'node:crypto';
import { createPubSub, createYoga } from 'graphql-yoga';
import type { ExecutionResult } from 'graphql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../db/create-prisma-client.js';
import type { ChangeTopics } from '../pubsub.js';
import { createLoaders } from '../loaders.js';
import { schema } from './index.js';

describe('Project goal GraphQL against Postgres', () => {
  const prisma = createPrismaClient();
  const slug = `goal-${randomUUID()}`;
  let ownerId: string;
  let outsiderId: string;
  let workspaceId: string;
  const yoga = createYoga({
    schema,
    maskedErrors: false,
    context: ({ request }) => ({
      prisma,
      userId: request.headers.get('x-test-viewer') ?? ownerId,
      loaders: createLoaders(prisma),
      pubsub: createPubSub<ChangeTopics>(),
    }),
  });

  async function query(source: string, variables: object, viewer = ownerId) {
    const response = await yoga.fetch('http://local/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-viewer': viewer },
      body: JSON.stringify({ query: source, variables }),
    });
    return (await response.json()) as ExecutionResult;
  }

  beforeAll(async () => {
    const user = (name: string) =>
      prisma.user.create({
        data: { name, email: `${name}-${slug}@example.com`, passwordHash: 'fixture' },
      });
    ownerId = (await user('owner')).id;
    outsiderId = (await user('outsider')).id;
    workspaceId = (
      await prisma.workspace.create({
        data: {
          name: 'Project goal tests',
          slug,
          createdById: ownerId,
          memberships: { create: { userId: ownerId, role: 'OWNER' } },
        },
      })
    ).id;
  });

  afterAll(async () => {
    try {
      if (workspaceId) {
        await prisma.task.deleteMany({ where: { workspaceId } });
        await prisma.project.deleteMany({ where: { workspaceId } });
        await prisma.workspace.deleteMany({ where: { slug } });
      }
      await prisma.user.deleteMany({
        where: { id: { in: [ownerId, outsiderId].filter(Boolean) } },
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('preserves ordered check state and guards reads, invalid input and concurrent writes', async () => {
    const project = await prisma.project.create({ data: { name: 'Goal', workspaceId } });
    const projectQuery = 'query($id: ID!) { project(id: $id) { doneWhen { text met } } }';
    const update = `mutation($id: ID!, $input: UpdateProjectInput!) {
      updateProject(id: $id, input: $input) { completedAt doneWhen { text met } }
    }`;
    const checks = [
      { text: 'Worker responds', met: true },
      { text: 'Owner verifies', met: false },
    ];
    const variables = {
      id: project.id,
      input: { doneWhen: checks, ifUpdatedAt: project.updatedAt },
    };
    expect((await query(projectQuery, { id: project.id })).data?.project).toEqual({ doneWhen: [] });
    expect((await query(projectQuery, { id: project.id }, outsiderId)).errors).toHaveLength(1);
    expect((await query(update, variables, outsiderId)).errors).toHaveLength(1);
    expect(
      (await query(update, { id: project.id, input: { doneWhen: [{ text: '', met: false }] } }))
        .errors?.[0].extensions?.code,
    ).toBe('BAD_USER_INPUT');
    expect((await query(update, variables)).data?.updateProject).toEqual({
      completedAt: null,
      doneWhen: checks,
    });
    expect(
      (await query(update, { ...variables, input: { ...variables.input, doneWhen: [] } }))
        .errors?.[0].extensions?.code,
    ).toBe('CONFLICT');
    expect((await query(projectQuery, { id: project.id })).data?.project).toEqual({
      doneWhen: checks,
    });
  });

  it('keeps a task’s finish time through unrelated edits, clears it on reopen and exposes it through the project', async () => {
    const project = await prisma.project.create({ data: { name: 'Goal tasks', workspaceId } });
    const task = await prisma.task.create({
      data: {
        title: 'Do the work',
        status: 'IN_REVIEW',
        workspaceId,
        projectId: project.id,
        sequenceNumber: 1,
        displayId: `${slug}-1`,
      },
    });
    expect(task.finishedAt).toBeNull();
    const finish = await query(
      `mutation($id: ID!) {
        updateTask(id: $id, input: { status: DONE }) { id status finishedAt }
      }`,
      { id: task.id },
    );
    const complete = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(complete.finishedAt).toBeInstanceOf(Date);
    expect(finish.data?.updateTask).toEqual({
      id: task.id,
      status: 'DONE',
      finishedAt: complete.finishedAt?.toISOString(),
    });
    const edit = await prisma.task.update({
      where: { id: task.id },
      data: { title: 'Did the work', status: 'DONE' },
    });
    expect(edit.finishedAt).toEqual(complete.finishedAt);
    const read = await query(
      'query($id: ID!) { project(id: $id) { tasks { id status finishedAt } } }',
      { id: project.id },
    );
    expect(read.data?.project).toEqual({
      tasks: [{ id: task.id, status: 'DONE', finishedAt: complete.finishedAt?.toISOString() }],
    });
    const reopened = await prisma.task.update({ where: { id: task.id }, data: { status: 'TODO' } });
    expect(reopened.finishedAt).toBeNull();
    const cancelled = await prisma.task.update({
      where: { id: task.id },
      data: { status: 'CANCELLED' },
    });
    expect(cancelled.finishedAt?.getTime()).toBeGreaterThanOrEqual(complete.finishedAt!.getTime());
  });
});
