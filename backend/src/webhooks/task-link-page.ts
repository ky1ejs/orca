import { escapeHtml, renderPage } from './render-page.js';
import { isDisplayId } from './display-id-parser.js';

export const TASK_LINK_PATH_PREFIX = '/tasks/';

/** The web app's origin from `WEB_APP_URL`, or null when it is unset or not http(s). */
function webAppOrigin(): string | null {
  const configured = process.env.WEB_APP_URL;
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * GET /tasks/:displayId — the page a PR's task link opens. GitHub only makes
 * http(s) links clickable, so `orca://` links can't go in a PR body directly.
 * The page shows no task data and makes no database lookup: anyone who can
 * read the PR can open it, so it only hands the ID on to the desktop app
 * (`orca://task/ID`) or the web app (`WEB_APP_URL/?task=ID`), which sign in
 * and check access as usual.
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
  const webOrigin = webAppOrigin();
  const webLink = webOrigin ? `${webOrigin}/?task=${encodeURIComponent(id)}` : null;

  const buttons = [
    `<a class="button" id="open-app" href="${escapeHtml(appLink)}">Open in the Orca app</a>`,
    webLink
      ? `<a class="button secondary" href="${escapeHtml(webLink)}">Open in the web app</a>`
      : '',
  ].join('');

  return renderPage(
    escapeHtml(id),
    `<h1>${escapeHtml(id)}</h1>
     <p>Open this task in Orca.</p>
     <div class="buttons">${buttons}</div>
     <script>
       (function() {
         // On a Mac with the desktop app, open it straight away. Phones and
         // tablets have no app to open, so they keep the buttons.
         var isDesktopMac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints === 0;
         if (isDesktopMac) window.location.href = ${JSON.stringify(appLink)};
       })();
     </script>`,
    `.buttons { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 1.25rem; }
     .button { display: block; padding: 0.6rem 1rem; border-radius: 6px; background: #e5e3de; color: #0e0d0c; text-decoration: none; font-size: 0.875rem; }
     .button.secondary { background: transparent; color: #e5e3de; border: 1px solid #333; }`,
  );
}
