import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from './__generated__/prisma/client.js';
import { createLoaders } from './loaders.js';

describe('blocking decision loaders', () => {
  it.each([
    ['task', 'blockingDecisionsByTaskId'],
    ['project', 'blockingDecisionsByProjectId'],
  ] as const)('batches %s reads and sees link changes on a later read', async (model, key) => {
    const decision = { id: 'decision-1' };
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        { id: 'parent-2', blockingDecisions: [decision] },
        { id: 'parent-1', blockingDecisions: [] },
      ])
      .mockResolvedValueOnce([{ id: 'parent-2', blockingDecisions: [] }]);
    const loaders = createLoaders({ [model]: { findMany } } as unknown as PrismaClient);

    const load = (id: string) => loaders[key].load(id);
    expect(await Promise.all([load('parent-1'), load('parent-2'), load('missing')])).toEqual([
      [],
      [decision],
      [],
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['parent-1', 'parent-2', 'missing'] } },
      }),
    );
    expect(await load('parent-2')).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
