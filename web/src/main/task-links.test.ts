import { describe, expect, it } from 'vitest';
import { parseTaskLink, setPendingTaskLink, takePendingTaskLink } from './task-links.js';

describe('parseTaskLink', () => {
  it('reads the display ID from an orca://task/ link', () => {
    expect(parseTaskLink('orca://task/PILLAR-12')).toBe('PILLAR-12');
    expect(parseTaskLink('orca://task/my-team-7')).toBe('MY-TEAM-7');
  });

  it('ignores other links and malformed IDs', () => {
    expect(parseTaskLink('orca://github/callback?installation_id=1')).toBeNull();
    expect(parseTaskLink('https://task/PILLAR-12')).toBeNull();
    expect(parseTaskLink('orca://task/PILLAR')).toBeNull();
    expect(parseTaskLink('orca://task/PILLAR-12/extra')).toBeNull();
    expect(parseTaskLink('orca://task/%E0%A4%A')).toBeNull();
    expect(parseTaskLink('not a url')).toBeNull();
  });
});

describe('pending task link', () => {
  it('hands the waiting ID over once', () => {
    setPendingTaskLink('PILLAR-12');
    expect(takePendingTaskLink()).toBe('PILLAR-12');
    expect(takePendingTaskLink()).toBeNull();
  });

  it('keeps only the newest link', () => {
    setPendingTaskLink('PILLAR-1');
    setPendingTaskLink('PILLAR-2');
    expect(takePendingTaskLink()).toBe('PILLAR-2');
  });
});
