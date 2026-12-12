import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real PR read and write run against a stubbed fetch; only the token is faked.
vi.mock('./github-api.js', async (importActual) => ({
  ...(await importActual<typeof import('./github-api.js')>()),
  getInstallationAccessToken: vi.fn().mockResolvedValue('installation-token'),
}));

import {
  TASK_LINK_END,
  TASK_LINK_START,
  __resetTaskLinkWriteLimitForTests,
  applyTaskLinkBlock,
  buildTaskLinkBlock,
  removeTaskLinkBlock,
  syncPullRequestTaskLink,
} from './pr-task-link.js';
import { getInstallationAccessToken } from './github-api.js';

const ORIGIN = 'https://orca-api.fly.dev';
const BLOCK = buildTaskLinkBlock(ORIGIN, 'PILLAR-12');

describe('task link block', () => {
  it('links to the task page on the public origin', () => {
    expect(BLOCK).toBe(
      `${TASK_LINK_START}\n**Orca task:** [PILLAR-12](${ORIGIN}/tasks/PILLAR-12)\n${TASK_LINK_END}`,
    );
  });

  it('keeps examples of the block inside code blocks', () => {
    const example = ['```markdown', BLOCK, '```', '', '~~~~', BLOCK, '```', '~~~~'].join('\n');
    expect(applyTaskLinkBlock(`Intro\n\n${example}`, BLOCK)).toBe(
      `${BLOCK}\n\nIntro\n\n${example}`,
    );
  });

  it('keeps an indented code example of the block', () => {
    const example = BLOCK.split('\n')
      .map((line) => `    ${line}`)
      .join('\n');
    expect(applyTaskLinkBlock(`Example:\n\n${example}`, BLOCK)).toBe(
      `${BLOCK}\n\nExample:\n\n${example}`,
    );
  });

  it('puts the block on top of an empty or missing body', () => {
    expect(applyTaskLinkBlock(null, BLOCK)).toBe(BLOCK);
    expect(applyTaskLinkBlock('', BLOCK)).toBe(BLOCK);
    expect(applyTaskLinkBlock('\n\n  \n', BLOCK)).toBe(BLOCK);
  });

  it('puts the block above the existing body and keeps the body as it was', () => {
    const body = '## Summary\n\nDoes a thing.\n\n- one\n- two\n';
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(`${BLOCK}\n\n${body}`);
  });

  it('leaves a body that already starts with the block unchanged', () => {
    const body = `${BLOCK}\n\nDoes a thing.`;
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(body);
  });

  it('treats Windows line endings from a web edit as the same body', () => {
    const body = `${BLOCK}\n\nLine one\nLine two`.replace(/\n/g, '\r\n');
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(`${BLOCK}\n\nLine one\nLine two`);
  });

  it('moves a block that an edit pushed down back to the top', () => {
    const body = `New summary from the agent.\n\n${BLOCK}\n\nMore text.`;
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(
      `${BLOCK}\n\nNew summary from the agent.\n\nMore text.`,
    );
  });

  it('replaces a block for another task or an old origin', () => {
    const old = buildTaskLinkBlock('http://localhost:4000', 'PILLAR-3');
    expect(applyTaskLinkBlock(`${old}\n\nBody`, BLOCK)).toBe(`${BLOCK}\n\nBody`);
  });

  it('leaves no duplicate when an edit removed only the markers', () => {
    const body = `**Orca task:** [PILLAR-12](${ORIGIN}/tasks/PILLAR-12)\n\nBody`;
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(`${BLOCK}\n\nBody`);
  });

  it('removes stray markers left by a partial delete', () => {
    const body = `${TASK_LINK_START}\nBody\n${TASK_LINK_END}`;
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(`${BLOCK}\n\nBody`);
  });

  it('keeps lines that only mention an Orca task', () => {
    const body = 'Orca task: see PILLAR-12 for context\n**Orca task:** discussed in standup';
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(`${BLOCK}\n\n${body}`);
  });

  it('collapses several copies into one', () => {
    const body = `${BLOCK}\n\n${BLOCK}\n\nBody`;
    expect(applyTaskLinkBlock(body, BLOCK)).toBe(`${BLOCK}\n\nBody`);
  });

  it('removes the block and the blank lines it leaves at the top', () => {
    expect(removeTaskLinkBlock(`${BLOCK}\n\nBody`)).toBe('Body');
    expect(removeTaskLinkBlock(BLOCK)).toBe('');
  });
});

describe('syncPullRequestTaskLink', () => {
  const fetchMock = vi.fn();
  const options = {
    installationId: 7,
    repository: 'ky1ejs/pillar',
    number: 3,
    displayId: 'PILLAR-12',
    publicOrigin: ORIGIN,
  };

  function respond(body: unknown, status = 200) {
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }

  beforeEach(() => {
    __resetTaskLinkWriteLimitForTests();
    fetchMock.mockReset();
    vi.mocked(getInstallationAccessToken).mockClear();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('makes no GitHub request when the webhook body is already right', async () => {
    const result = await syncPullRequestTaskLink({ ...options, knownBody: `${BLOCK}\n\nBody` });
    expect(result).toBe('unchanged');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getInstallationAccessToken).not.toHaveBeenCalled();
  });

  it('reads the current body and writes the block on top of it', async () => {
    fetchMock
      .mockImplementationOnce(() => respond({ body: 'Newest body', state: 'open' }))
      .mockImplementationOnce(() => respond({}));

    const result = await syncPullRequestTaskLink({ ...options, knownBody: 'Older body' });

    expect(result).toBe('updated');
    const [readUrl] = fetchMock.mock.calls[0];
    expect(readUrl).toBe('https://api.github.com/repos/ky1ejs/pillar/pulls/3');
    const [writeUrl, writeInit] = fetchMock.mock.calls[1];
    expect(writeUrl).toBe('https://api.github.com/repos/ky1ejs/pillar/pulls/3');
    expect(writeInit.method).toBe('PATCH');
    expect(JSON.parse(writeInit.body)).toEqual({ body: `${BLOCK}\n\nNewest body` });
  });

  it('does not write when the current body on GitHub is already right', async () => {
    fetchMock.mockImplementationOnce(() => respond({ body: BLOCK, state: 'open' }));
    const result = await syncPullRequestTaskLink({ ...options, knownBody: 'stale' });
    expect(result).toBe('unchanged');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('leaves closed PRs alone', async () => {
    fetchMock.mockImplementationOnce(() => respond({ body: 'Body', state: 'closed' }));
    expect(await syncPullRequestTaskLink(options)).toBe('skipped-closed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('removes the block when no task is given', async () => {
    fetchMock
      .mockImplementationOnce(() => respond({ body: `${BLOCK}\n\nBody`, state: 'open' }))
      .mockImplementationOnce(() => respond({}));

    expect(await syncPullRequestTaskLink({ ...options, displayId: null })).toBe('updated');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ body: 'Body' });
  });

  it('reports a missing write permission without throwing', async () => {
    fetchMock
      .mockImplementationOnce(() => respond({ body: 'Body', state: 'open' }))
      .mockImplementationOnce(() => respond({ message: 'Resource not accessible' }, 403));

    expect(await syncPullRequestTaskLink(options)).toBe('failed');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Read and write'));
  });

  it('tries a failed sync once more, reading the body again', async () => {
    vi.useFakeTimers();
    try {
      fetchMock
        .mockRejectedValueOnce(new Error('offline'))
        .mockImplementationOnce(() => respond({ body: 'Edited meanwhile', state: 'open' }))
        .mockImplementationOnce(() => respond({}));

      expect(await syncPullRequestTaskLink({ ...options, knownBody: 'Body' })).toBe('failed');
      await vi.advanceTimersByTimeAsync(30_000);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
        body: `${BLOCK}\n\nEdited meanwhile`,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries only once', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockRejectedValue(new Error('offline'));
      await syncPullRequestTaskLink(options);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('still failing'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a network failure without throwing', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await syncPullRequestTaskLink(options)).toBe('failed');
  });

  it('stops rewriting a PR whose body keeps losing the block', async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === 'PATCH' ? respond({}) : respond({ body: 'Body', state: 'open' }),
    );

    const results = [];
    for (let i = 0; i < 6; i++) results.push(await syncPullRequestTaskLink(options));

    expect(results.slice(0, 5)).toEqual(Array(5).fill('updated'));
    expect(results[5]).toBe('rate-limited');
  });

  it('refuses a display ID that is not one', async () => {
    expect(await syncPullRequestTaskLink({ ...options, displayId: 'x](y' })).toBe('failed');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
