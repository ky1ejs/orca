import { vi } from 'vitest';

/**
 * Gives a mock Prisma client a $transaction that runs its callback on the
 * mock itself, for code that writes through writeChanges (changes.ts).
 */
export function withTransactions<T extends object>(prisma: T) {
  return Object.assign(withChangeFeed(prisma), {
    $transaction: vi.fn((work: (tx: T) => unknown) => work(prisma)),
  });
}

/**
 * Every write through writeChanges also records its changes in the change
 * feed (change-feed/record.ts). This fills in the models recording uses that a
 * mock Prisma client lacks, with mocks that accept the writes.
 */
export function withChangeFeed<T extends object>(prisma: T): T {
  const client = prisma as {
    workspace?: object;
    changeFeedHead?: object;
    changeEvent?: object;
  };
  client.workspace = { findMany: vi.fn().mockResolvedValue([]), ...client.workspace };
  client.changeFeedHead ??= {
    updateManyAndReturn: vi.fn(async ({ data }: { data: { seq: { increment: number } } }) => [
      { seq: data.seq.increment },
    ]),
  };
  client.changeEvent ??= {
    createMany: vi.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
  };
  return prisma;
}
