import { escapeHtml, renderPage } from './render-page.js';
import { isDisplayId } from './display-id-parser.js';
import { httpOrigin } from '../http-origin.js';

export const TASK_LINK_PATH_PREFIX = '/tasks/';

/** How long a saved web app choice waits, so the reader can choose again. */
const WEB_REDIRECT_DELAY_MS = 1500;

/**
 * Runs in the reader's browser. A page can't tell whether the desktop app is
 * installed or wanted, so it never guesses: the first visit shows both
 * buttons, and "Remember my choice" saves `app` or `web` in this browser's
 * localStorage. Later visits open the saved choice. The desktop app leaves
 * the page on screen, so it opens at once. The web app waits a short pause
 * that shows "Choose again", which clears the choice: a redirect made while
 * the page loads replaces it in the history, so the reader can't come back to
 * it with Back. The pause starts once the tab is shown, and any key or
 * pointer press, or a button, cancels it, so a keyboard user isn't raced by
 * it. A Back that does land
 * here doesn't redirect again. It reads the links from the buttons, so
 * nothing is written into the script. Without JavaScript the buttons still
 * work.
 */
const SCRIPT = `(function () {
  var KEY = 'orca.taskLinkTarget';
  var buttons = { app: document.getElementById('open-app'), web: document.getElementById('open-web') };
  var remember = document.getElementById('remember');
  var rememberRow = document.getElementById('remember-row');
  var saved = document.getElementById('saved');
  var savedTarget = document.getElementById('saved-target');
  var NAMES = { app: 'the Orca app', web: 'the web app' };

  function isChoice(value) {
    return (value === 'app' || value === 'web') && !!buttons[value];
  }
  function read() {
    try { return window.localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function write(value) {
    try {
      if (value) window.localStorage.setItem(KEY, value);
      else window.localStorage.removeItem(KEY);
    } catch (e) {}
  }
  function show(choice) {
    rememberRow.hidden = !!choice;
    saved.hidden = !choice;
    savedTarget.textContent = choice ? NAMES[choice] : '';
  }
  function cameBack() {
    var perf = window.performance;
    var entry = perf && perf.getEntriesByType && perf.getEntriesByType('navigation')[0];
    return !!entry && entry.type === 'back_forward';
  }

  var timer = null;
  var stopped = false;
  function cancel() {
    stopped = true;
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  }

  ['app', 'web'].forEach(function (name) {
    if (!buttons[name]) return;
    buttons[name].addEventListener('click', function () {
      cancel();
      if (!remember.checked) return;
      write(name);
      show(name);
    });
  });
  document.getElementById('choose-again').addEventListener('click', function () {
    cancel();
    write(null);
    remember.checked = false;
    show(null);
  });

  var choice = read();
  if (!isChoice(choice)) choice = null;
  show(choice);
  if (!choice || cameBack()) return;
  var target = buttons[choice].href;
  if (choice === 'app') {
    window.location.href = target;
    return;
  }
  // A tab opened in the background waits until it's shown, so the reader sees the pause.
  function start() {
    if (stopped || timer !== null || document.hidden) return;
    document.removeEventListener('visibilitychange', start);
    timer = window.setTimeout(function () { window.location.href = target; }, ${WEB_REDIRECT_DELAY_MS});
  }
  document.addEventListener('visibilitychange', start);
  start();
  document.addEventListener('keydown', cancel);
  document.addEventListener('pointerdown', cancel);
})();`;

/**
 * GET /tasks/:displayId — the page a PR's task link opens. GitHub only makes
 * http(s) links clickable, so `orca://` links can't go in a PR body directly.
 * The page shows no task data and makes no database lookup: anyone who can
 * read the PR can open it, so it only hands the ID on to the desktop app
 * (`orca://task/ID`) or the web app (`WEB_APP_URL/?task=ID`), which sign in
 * and check access as usual. Which one opens is the reader's choice, which
 * their browser can remember (decision record 0025).
 */
export function handleTaskLinkPage(request: Request, pathname: string): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405 });
  }
  let displayId: string;
  try {
    displayId = decodeURIComponent(pathname.slice(TASK_LINK_PATH_PREFIX.length));
  } catch {
    return new Response('Not found', { status: 404 });
  }
  if (!isDisplayId(displayId)) {
    return new Response('Not found', { status: 404 });
  }

  const id = displayId.toUpperCase();
  const appLink = `orca://task/${encodeURIComponent(id)}`;
  const webOrigin = httpOrigin(process.env.WEB_APP_URL);
  const webLink = webOrigin ? `${webOrigin}/?task=${encodeURIComponent(id)}` : null;

  const buttons = [
    `<a class="button" id="open-app" href="${escapeHtml(appLink)}">Open in the Orca app</a>`,
    webLink
      ? `<a class="button secondary" id="open-web" href="${escapeHtml(webLink)}">Open in the web app</a>`
      : '',
  ].join('');

  return renderPage(
    escapeHtml(id),
    `<h1>${escapeHtml(id)}</h1>
     <p>Open this task in Orca.</p>
     <p class="saved" id="saved" hidden>This browser opens task links in <span id="saved-target"></span>. Not what you wanted? <button type="button" class="link" id="choose-again">Choose again</button></p>
     <div class="buttons">${buttons}</div>
     <label class="remember" id="remember-row" hidden><input type="checkbox" id="remember"> Remember my choice in this browser</label>
     <script>${SCRIPT}</script>`,
    `[hidden] { display: none !important; }
     .buttons { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 1.25rem; }
     .button { display: block; padding: 0.6rem 1rem; border-radius: 6px; background: #e5e3de; color: #0e0d0c; text-decoration: none; font-size: 0.875rem; }
     .button.secondary { background: transparent; color: #e5e3de; border: 1px solid #333; }
     .remember { display: flex; align-items: center; justify-content: center; gap: 0.4rem; margin-top: 1rem; color: #9b9a97; font-size: 0.8125rem; cursor: pointer; }
     .link { background: none; border: none; padding: 0; color: #e5e3de; text-decoration: underline; font: inherit; cursor: pointer; }`,
  );
}
