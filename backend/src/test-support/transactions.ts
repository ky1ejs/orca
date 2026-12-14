import { vi } from 'vitest';

/**
 * Gives a mock Prisma client a $transaction that runs its callback on the
 * mock itself, for code that writes through writeChanges (changes.ts).
 */
export function withTransactions<T extends object>(prisma: T) {
  return Object.assign(prisma, {
    $transaction: vi.fn((work: (tx: T) => unknown) => work(prisma)),
  });
}
