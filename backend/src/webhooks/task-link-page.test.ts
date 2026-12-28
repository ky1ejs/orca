import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleTaskLinkPage } from './task-link-page.js';

function get(path: string, method = 'GET') {
  return handleTaskLinkPage(new Request(`https://orca.test${path}`, { method }), path);
}

// vitest loads backend/.env, which may set the web app's address.
beforeEach(() => {
  vi.stubEnv('ORCA_APP_URL', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('handleTaskLinkPage', () => {
  it('offers the desktop app for a display ID', async () => {
    const res = get('/tasks/pillar-12');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('href="orca://task/PILLAR-12"');
    expect(html).toContain('<h1>PILLAR-12</h1>');
    expect(html).not.toContain('Open in the web app');
  });

  it('offers the web app when ORCA_APP_URL is set', async () => {
    vi.stubEnv('ORCA_APP_URL', 'https://orca.example.com/some/path');
    const html = await get('/tasks/PILLAR-12').text();
    expect(html).toContain('href="https://orca.example.com/?task=PILLAR-12"');
  });

  it('ignores an ORCA_APP_URL that is not http(s)', async () => {
    vi.stubEnv('ORCA_APP_URL', 'javascript:alert(1)');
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
  hidden?: boolean;
}

/** Runs the page's own inline script against a fake browser. */
async function runPage({
  saved = null,
  web = true,
  navigationType = 'navigate',
  storageThrows = false,
  hidden = false,
}: RunOptions = {}) {
  if (web) vi.stubEnv('ORCA_APP_URL', 'https://orca.example.com');
  const html = await get('/tasks/PILLAR-12').text();
  const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1];
  if (!script) throw new Error('no script on the page');

  // The page's own elements, by the ids and links the handler rendered.
  const elements: Record<string, FakeElement> = {};
  for (const [tag] of html.matchAll(/<[a-z]+ [^>]*\bid="[^"]+"[^>]*>/g)) {
    const id = /\bid="([^"]+)"/.exec(tag)![1]!;
    const element = new FakeElement(/\bhref="([^"]+)"/.exec(tag)?.[1] ?? '');
    element.hidden = /\shidden[\s>]/.test(tag);
    elements[id] = element;
  }

  const store = new Map<string, string>();
  if (saved !== null) store.set('orca.taskLinkTarget', saved);
  const fail = () => {
    throw new Error('SecurityError');
  };
  const location = { href: 'https://orca.test/tasks/PILLAR-12' };
  const timers = new Map<number, { run: () => void; ms: number }>();
  let nextTimer = 1;
  const window = {
    setTimeout: (run: () => void, ms: number) => {
      timers.set(nextTimer, { run, ms });
      return nextTimer++;
    },
    clearTimeout: (id: number) => timers.delete(id),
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
  const documentListeners = new Map<string, () => void>();
  const document = {
    hidden,
    getElementById: (id: string) => elements[id] ?? null,
    addEventListener: (type: string, listener: () => void) => documentListeners.set(type, listener),
    removeEventListener: (type: string) => documentListeners.delete(type),
  };

  new Function('window', 'document', script)(window, document);
  /** Runs the timers left pending, as if the reader waited. */
  const wait = () => {
    for (const [id, timer] of [...timers]) {
      timers.delete(id);
      timer.run();
    }
  };
  /** Fires a document event, such as a key press. */
  const fire = (type: string) => documentListeners.get(type)?.();
  /** Shows the tab, as if the reader switched to it. */
  const showTab = () => {
    document.hidden = false;
    fire('visibilitychange');
  };
  return { elements, store, location, timers, wait, fire, showTab };
}

describe('task link page script', () => {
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

  it('opens a saved app choice straight away', async () => {
    const { location, elements } = await runPage({ saved: 'app' });
    expect(location.href).toBe('orca://task/PILLAR-12');
    expect(elements.saved!.hidden).toBe(false);
    expect(elements['saved-target']!.textContent).toBe('the Orca app');
  });

  it('opens a saved web choice after a pause that shows Choose again', async () => {
    const page = await runPage({ saved: 'web' });
    expect(page.location.href).toBe('https://orca.test/tasks/PILLAR-12');
    expect(page.elements.saved!.hidden).toBe(false);
    expect([...page.timers.values()].map((t) => t.ms)).toEqual([1500]);
    page.wait();
    expect(page.location.href).toBe('https://orca.example.com/?task=PILLAR-12');
  });

  it('cancels the pending web redirect on Choose again', async () => {
    const page = await runPage({ saved: 'web' });
    page.elements['choose-again']!.click();
    page.wait();
    expect(page.location.href).toBe('https://orca.test/tasks/PILLAR-12');
    expect(page.store.size).toBe(0);
  });

  it.each(['open-app', 'open-web'])('cancels the pending web redirect on %s', async (button) => {
    const page = await runPage({ saved: 'web' });
    page.elements[button]!.click();
    page.wait();
    expect(page.location.href).toBe('https://orca.test/tasks/PILLAR-12');
    expect(page.timers.size).toBe(0);
  });

  it.each(['keydown', 'pointerdown'])('cancels the pending web redirect on %s', async (type) => {
    const page = await runPage({ saved: 'web' });
    page.fire(type);
    page.wait();
    expect(page.location.href).toBe('https://orca.test/tasks/PILLAR-12');
    expect(page.store.get('orca.taskLinkTarget')).toBe('web');
  });

  it('starts the web pause only once a background tab is shown', async () => {
    const page = await runPage({ saved: 'web', hidden: true });
    expect(page.timers.size).toBe(0);
    page.showTab();
    expect(page.timers.size).toBe(1);
    page.showTab();
    expect(page.timers.size).toBe(1);
    page.wait();
    expect(page.location.href).toBe('https://orca.example.com/?task=PILLAR-12');
  });

  it('starts no pause in a background tab after Choose again', async () => {
    const page = await runPage({ saved: 'web', hidden: true });
    page.elements['choose-again']!.click();
    page.showTab();
    expect(page.timers.size).toBe(0);
  });

  it('stays on the page when the reader comes back to it', async () => {
    const page = await runPage({ saved: 'web', navigationType: 'back_forward' });
    page.wait();
    expect(page.location.href).toBe('https://orca.test/tasks/PILLAR-12');
    const { elements } = page;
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

  it('lets a reader with a saved app choice change to the web app', async () => {
    const page = await runPage({ saved: 'app' });
    page.elements['choose-again']!.click();
    page.elements.remember!.checked = true;
    page.elements['open-web']!.click();
    expect(page.store.get('orca.taskLinkTarget')).toBe('web');
    expect(page.elements['saved-target']!.textContent).toBe('the web app');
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
