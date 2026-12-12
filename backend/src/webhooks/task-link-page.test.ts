import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleTaskLinkPage } from './task-link-page.js';

function get(path: string, method = 'GET') {
  return handleTaskLinkPage(new Request(`https://orca.test${path}`, { method }), path);
}

describe('handleTaskLinkPage', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('offers the desktop app for a display ID', async () => {
    const res = get('/tasks/pillar-12');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('href="orca://task/PILLAR-12"');
    expect(html).toContain('<h1>PILLAR-12</h1>');
    expect(html).not.toContain('Open in the web app');
  });

  it('offers the web app when WEB_APP_URL is set', async () => {
    vi.stubEnv('WEB_APP_URL', 'https://orca.example.com/some/path');
    const html = await get('/tasks/PILLAR-12').text();
    expect(html).toContain('href="https://orca.example.com/?task=PILLAR-12"');
  });

  it('ignores a WEB_APP_URL that is not http(s)', async () => {
    vi.stubEnv('WEB_APP_URL', 'javascript:alert(1)');
    const html = await get('/tasks/PILLAR-12').text();
    expect(html).not.toContain('Open in the web app');
  });

  it.each(['/tasks/', '/tasks/PILLAR', '/tasks/<script>-1', '/tasks/%E0%A4%A', '/tasks/A-1/x'])(
    'returns 404 for %s',
    (path) => {
      expect(get(path).status).toBe(404);
    },
  );

  it('refuses other methods', () => {
    expect(get('/tasks/PILLAR-12', 'POST').status).toBe(405);
  });
});
