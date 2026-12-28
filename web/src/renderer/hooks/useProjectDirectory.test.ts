// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useProjectDirectory } from './useProjectDirectory.js';

const { get, set } = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('../platform/usePlatform.js', () => {
  const platform = { kind: 'electron', orca: { projectDir: { get, set } } };
  return { usePlatform: () => platform };
});

it('clears the previous directory immediately and ignores late project results', async () => {
  const previous = Promise.withResolvers<{ directory: string }>();
  const current = Promise.withResolvers<{ directory: string }>();
  get
    .mockResolvedValueOnce({ directory: '/initial' })
    .mockReturnValueOnce(previous.promise)
    .mockReturnValueOnce(current.promise);
  const { result, rerender } = renderHook(({ id }) => useProjectDirectory(id), {
    initialProps: { id: 'initial' },
  });
  await act(async () => {});
  expect(result.current.directory).toBe('/initial');

  rerender({ id: 'previous' });
  expect(result.current).toMatchObject({ directory: undefined, loading: true });
  rerender({ id: 'current' });
  await act(async () => current.resolve({ directory: '/current' }));
  await act(async () => previous.resolve({ directory: '/previous' }));
  expect(result.current).toMatchObject({ directory: '/current', loading: false });
});
