import { describe, expect, it, vi } from 'vitest';
import {
  checkMetadataInput,
  mergeTaskMetadata,
  metadataEntries,
  readMetadata,
} from './task-metadata.js';

describe('readMetadata', () => {
  it('keeps only string values of an object', () => {
    expect(readMetadata({ metadata: { a: '1', b: 2, c: null } })).toEqual({ a: '1' });
    expect(readMetadata({ metadata: ['a'] })).toEqual({});
    expect(readMetadata({ metadata: null })).toEqual({});
  });
});

describe('metadataEntries', () => {
  it('lists entries by key', () => {
    expect(metadataEntries({ metadata: { round: '2', owner: 'loop' } })).toEqual([
      { key: 'owner', value: 'loop' },
      { key: 'round', value: '2' },
    ]);
  });
});

describe('checkMetadataInput', () => {
  it('accepts keys of letters, digits and . _ : -, and null values', () => {
    expect(checkMetadataInput([{ key: 'loop.owner:v1_a-b', value: 'x' }, { key: 'b' }])).toEqual([
      { key: 'loop.owner:v1_a-b', value: 'x' },
      { key: 'b', value: null },
    ]);
  });

  it.each(['', 'has space', 'a/b', 'a=b', '__proto__', 'k'.repeat(101)])(
    'refuses the key %j',
    (key) => {
      expect(() => checkMetadataInput([{ key, value: 'x' }])).toThrow(/must be 1 to 100/);
    },
  );

  it('refuses a key given twice and an over-long value', () => {
    expect(() =>
      checkMetadataInput([
        { key: 'a', value: '1' },
        { key: 'a', value: null },
      ]),
    ).toThrow(/more than once/);
    expect(() => checkMetadataInput([{ key: 'a', value: 'x'.repeat(2_001) }])).toThrow(
      /longer than 2000/,
    );
  });
});

describe('mergeTaskMetadata', () => {
  function tx(metadata: unknown) {
    const current = { id: 't1', metadata };
    return {
      task: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(current),
        update: vi.fn(({ data }) => Promise.resolve({ ...current, ...data })),
      },
    };
  }

  it('sets and removes keys, keeps the others, and audits each change', async () => {
    const client = tx({ owner: 'loop', round: '1', keep: 'yes' });
    const { task, changes } = await mergeTaskMetadata(client as never, 't1', [
      { key: 'round', value: '2' },
      { key: 'owner', value: null },
      { key: 'new', value: 'v' },
    ]);
    expect(client.task.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { metadata: { round: '2', keep: 'yes', new: 'v' } },
    });
    expect(task.metadata).toEqual({ round: '2', keep: 'yes', new: 'v' });
    expect(changes).toEqual([
      { field: 'metadata', oldValue: 'round=1', newValue: 'round=2' },
      { field: 'metadata', oldValue: 'owner=loop', newValue: null },
      { field: 'metadata', oldValue: null, newValue: 'new=v' },
    ]);
  });

  it('writes nothing when no value changes', async () => {
    const client = tx({ round: '1' });
    const { changes } = await mergeTaskMetadata(client as never, 't1', [
      { key: 'round', value: '1' },
      { key: 'gone', value: null },
    ]);
    expect(changes).toEqual([]);
    expect(client.task.update).not.toHaveBeenCalled();
  });

  it('treats keys named like object properties as plain keys', async () => {
    const client = tx({});
    const { changes } = await mergeTaskMetadata(client as never, 't1', [
      { key: 'constructor', value: 'a' },
      { key: 'toString', value: null },
    ]);
    expect(changes).toEqual([{ field: 'metadata', oldValue: null, newValue: 'constructor=a' }]);
    expect(client.task.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { metadata: { constructor: 'a' } },
    });
  });

  it('refuses more than 50 keys', async () => {
    const full = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 'v']));
    await expect(
      mergeTaskMetadata(tx(full) as never, 't1', [{ key: 'one-more', value: 'v' }]),
    ).rejects.toThrow(/at most 50/);
  });
});
