import { describe, expect, it, vi } from 'vitest';
import { appendDescription, descriptionAppendText, lockForUpdate } from './guarded-update.js';

describe('descriptionAppendText', () => {
  it('is undefined when nothing is appended', () => {
    expect(descriptionAppendText({})).toBeUndefined();
    expect(descriptionAppendText({ descriptionAppend: null })).toBeUndefined();
  });

  it('keeps the text as given', () => {
    expect(descriptionAppendText({ descriptionAppend: '- step 2 done ' })).toBe('- step 2 done ');
  });

  it('refuses description and descriptionAppend together, even a null description', () => {
    expect(() => descriptionAppendText({ description: 'x', descriptionAppend: 'y' })).toThrow(
      /can't be given together/,
    );
    expect(() => descriptionAppendText({ description: null, descriptionAppend: 'y' })).toThrow(
      /can't be given together/,
    );
  });

  it('refuses blank and over-long text', () => {
    expect(() => descriptionAppendText({ descriptionAppend: '  \n' })).toThrow(/empty/);
    expect(() => descriptionAppendText({ descriptionAppend: 'x'.repeat(20_001) })).toThrow(
      /longer than 20000/,
    );
  });
});

describe('lockForUpdate', () => {
  const at = new Date('2026-12-14T06:00:00.123Z');

  function tx(rows: Array<{ updatedAt: Date }>) {
    return { $queryRaw: vi.fn().mockResolvedValue(rows) } as never;
  }

  it('locks the row with FOR UPDATE', async () => {
    const client = tx([{ updatedAt: at }]) as { $queryRaw: ReturnType<typeof vi.fn> };
    await lockForUpdate(client as never, 'Task', 't1', undefined);
    const [strings, ...values] = client.$queryRaw.mock.calls[0];
    expect(strings.join('?')).toMatch(/SELECT "updatedAt" FROM \? WHERE "id" = \? FOR UPDATE/);
    expect(values[1]).toBe('t1');
  });

  it('passes when ifUpdatedAt matches to the millisecond', async () => {
    await expect(
      lockForUpdate(tx([{ updatedAt: at }]), 'Project', 'p1', new Date(at.getTime())),
    ).resolves.toBeUndefined();
  });

  it('refuses with CONFLICT and the current updatedAt when the row changed', async () => {
    const later = new Date(at.getTime() + 1);
    await expect(lockForUpdate(tx([{ updatedAt: later }]), 'Task', 't1', at)).rejects.toMatchObject(
      {
        message: expect.stringMatching(/task changed after 2026-12-14T06:00:00.123Z/),
        extensions: { code: 'CONFLICT', updatedAt: later.toISOString() },
      },
    );
  });

  it('gives NOT_FOUND when the row is gone', async () => {
    await expect(lockForUpdate(tx([]), 'Task', 't1', null)).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND' },
    });
  });
});

describe('appendDescription', () => {
  it('appends in one UPDATE, with the text as a parameter', async () => {
    const client = { $executeRaw: vi.fn().mockResolvedValue(1) };
    await appendDescription(client as never, 'Project', 'p1', "it's done; DROP TABLE");
    const [strings, ...values] = client.$executeRaw.mock.calls[0];
    expect(strings.join('?')).toMatch(/^\s*UPDATE \?\s+SET "description" = CASE/);
    expect(values).toContain("it's done; DROP TABLE");
    expect(values).toContain('\n');
    expect(values.at(-1)).toBe('p1');
  });
});
