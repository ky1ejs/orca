import { describe, expect, it } from 'vitest';
import { splitDoneProjects } from './done-projects.js';

describe('splitDoneProjects', () => {
  it('keeps active projects in order and puts the latest done first', () => {
    const a = { id: 'a', completedAt: null };
    const b = { id: 'b', completedAt: '2026-12-01T00:00:00.000Z' };
    const c = { id: 'c' };
    const d = { id: 'd', completedAt: '2026-12-20T00:00:00.000Z' };
    expect(splitDoneProjects([a, b, c, d])).toEqual({ active: [a, c], done: [d, b] });
  });
});
