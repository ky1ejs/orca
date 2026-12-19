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

  it('keeps the remember and choose-again controls hidden until the script runs', async () => {
    const html = await get('/tasks/PILLAR-12').text();
    expect(html).toMatch(/<label class="remember" id="remember-row" hidden>/);
    expect(html).toMatch(/<p class="saved" id="saved" hidden>/);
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

/** Just enough of a DOM element for the page's script. */
class FakeElement {
  hidden = false;
  checked = false;
  textContent = '';
  private listeners: (() => void)[] = [];
  constructor(public href = '') {}
  addEventListener(type: string, listener: () => void) {
    if (type === 'click') this.listeners.push(listener);
  }
  click() {
    for (const listener of this.listeners) listener();
  }
}

interface RunOptions {
  saved?: string | null;
  web?: boolean;
  navigationType?: string;
  storageThrows?: boolean;
}

/** Runs the page's own inline script against a fake browser. */
async function runPage({
  saved = null,
  web = true,
  navigationType = 'navigate',
  storageThrows = false,
}: RunOptions = {}) {
  if (web) vi.stubEnv('WEB_APP_URL', 'https://orca.example.com');
  const html = await get('/tasks/PILLAR-12').text();
  const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1];
  if (!script) throw new Error('no script on the page');

  const elements: Record<string, FakeElement> = {
    'open-app': new FakeElement('orca://task/PILLAR-12'),
    remember: new FakeElement(),
    'remember-row': new FakeElement(),
    saved: new FakeElement(),
    'saved-target': new FakeElement(),
    'choose-again': new FakeElement(),
  };
  if (web) elements['open-web'] = new FakeElement('https://orca.example.com/?task=PILLAR-12');
  for (const id of ['remember-row', 'saved']) elements[id]!.hidden = true;

  const store = new Map<string, string>();
  if (saved !== null) store.set('orca.taskLinkTarget', saved);
  const fail = () => {
    throw new Error('SecurityError');
  };
  const location = { href: 'https://orca.test/tasks/PILLAR-12' };
  const window = {
    localStorage: storageThrows
      ? { getItem: fail, setItem: fail, removeItem: fail }
      : {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
          removeItem: (k: string) => store.delete(k),
        },
    performance: { getEntriesByType: () => [{ type: navigationType }] },
    location,
  };
  const document = { getElementById: (id: string) => elements[id] ?? null };

  new Function('window', 'document', script)(window, document);
  return { elements, store, location };
}

describe('task link page script', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('shows both buttons and the remember tick on a first visit, with no redirect', async () => {
    const { elements, location } = await runPage();
    expect(location.href).toBe('https://orca.test/tasks/PILLAR-12');
    expect(elements['remember-row']!.hidden).toBe(false);
    expect(elements.saved!.hidden).toBe(true);
  });

  it('saves the choice only when the tick is on', async () => {
    const page = await runPage();
    page.elements['open-web']!.click();
    expect(page.store.size).toBe(0);

    page.elements.remember!.checked = true;
    page.elements['open-app']!.click();
    expect(page.store.get('orca.taskLinkTarget')).toBe('app');
    expect(page.elements.saved!.hidden).toBe(false);
    expect(page.elements['saved-target']!.textContent).toBe('the Orca app');
    expect(page.elements['remember-row']!.hidden).toBe(true);
  });

  it.each([
    ['app', 'orca://task/PILLAR-12'],
    ['web', 'https://orca.example.com/?task=PILLAR-12'],
  ])('opens a saved %s choice straight away', async (saved, target) => {
    const { location, elements } = await runPage({ saved });
    expect(location.href).toBe(target);
    expect(elements.saved!.hidden).toBe(false);
  });

  it('stays on the page when the reader comes back to it', async () => {
    const { location, elements } = await runPage({ saved: 'web', navigationType: 'back_forward' });
    expect(location.href).toBe('https://orca.test/tasks/PILLAR-12');
    expect(elements['saved-target']!.textContent).toBe('the web app');
  });

  it('clears the saved choice on Choose again', async () => {
    const page = await runPage({ saved: 'app', navigationType: 'back_forward' });
    page.elements.remember!.checked = true;
    page.elements['choose-again']!.click();
    expect(page.store.size).toBe(0);
    expect(page.elements.remember!.checked).toBe(false);
    expect(page.elements.saved!.hidden).toBe(true);
    expect(page.elements['remember-row']!.hidden).toBe(false);
  });

  it('ignores a saved web choice when the page has no web app link', async () => {
    const { location, elements } = await runPage({ saved: 'web', web: false });
    expect(location.href).toBe('https://orca.test/tasks/PILLAR-12');
    expect(elements.saved!.hidden).toBe(true);
  });

  it.each(['toString', 'constructor', 'other'])('ignores a stored value of %s', async (saved) => {
    const { location } = await runPage({ saved });
    expect(location.href).toBe('https://orca.test/tasks/PILLAR-12');
  });

  it('still works when the browser refuses storage', async () => {
    const page = await runPage({ storageThrows: true });
    page.elements.remember!.checked = true;
    expect(() => page.elements['open-web']!.click()).not.toThrow();
    expect(page.location.href).toBe('https://orca.test/tasks/PILLAR-12');
  });
});
