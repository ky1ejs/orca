import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const PAGE = `${E2E_ORIGIN}/e2e/attachments/`;
// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
// A 1x1 GIF and a 1x1 WebP.
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const WEBP = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64');
const LOG = 'launch ok\nfeed: empty\n';
const PDF = '%PDF-1.4\n';
const IMAGES: Record<string, [string, Buffer]> = {
  shot: ['image/png', PNG],
  gif: ['image/gif', GIF],
  webp: ['image/webp', WEBP],
};
const FILES: Record<string, [string, string, string]> = {
  log: ['text/plain; charset=utf-8', 'attachment-4.txt', LOG],
  pdf: ['application/pdf', 'attachment-5.pdf', PDF],
};

test('images show as thumbnails, and a log and a PDF download as files', async ({
  page,
}, testInfo) => {
  const requested: string[] = [];
  // The backend's GET /attachments/:id, as the route serves each type.
  await page.route(
    (url) => url.pathname.startsWith('/attachments/'),
    (route) => {
      const id = new URL(route.request().url()).pathname.split('/').pop()!;
      requested.push(id);
      const headers = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' };
      if (IMAGES[id]) {
        const [contentType, body] = IMAGES[id];
        return route.fulfill({ contentType, headers, body });
      }
      const [contentType, filename, body] = FILES[id];
      return route.fulfill({
        contentType,
        headers: {
          ...headers,
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Security-Policy': 'sandbox',
        },
        body,
      });
    },
  );
  await page.goto(PAGE);

  for (const name of ['attachment-1.png', 'attachment-2.gif', 'attachment-3.webp']) {
    const thumbnail = page.getByRole('img', { name });
    await expect(thumbnail).toHaveAttribute('src', /^blob:/);
    // Decoded, not a broken image.
    await expect
      .poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(1);
  }
  await expect(page.getByTestId('attachment-log')).toContainText('attachment-4.txt');
  await expect(page.getByTestId('attachment-log')).toContainText('23 B');
  await expect(page.getByTestId('attachment-pdf')).toContainText('attachment-5.pdf');
  await expect(page.getByTestId('attachment-pdf')).toContainText('9 B');
  // Files are fetched only when asked for, and never shown as images.
  expect(requested.sort()).toEqual(['gif', 'shot', 'webp']);
  await expect(page.getByRole('img', { name: 'attachment-4.txt' })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'attachment-5.pdf' })).toHaveCount(0);
  await testInfo.attach('attachments', { body: await page.screenshot(), contentType: 'image/png' });

  for (const [filename, body] of [
    ['attachment-4.txt', LOG],
    ['attachment-5.pdf', PDF],
  ]) {
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: `Download ${filename}` }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(filename);
    expect(await readFile(await download.path(), 'utf8')).toBe(body);
    // Saving the file leaves the page where it was.
    expect(page.url()).toBe(PAGE);
    await expect(page.getByRole('button', { name: `Download ${filename}` })).toBeEnabled();
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`a failed thumbnail keeps a visible border in ${theme} mode`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.route(
      (url) => url.pathname.startsWith('/attachments/'),
      (route) => route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' } }),
    );
    await page.goto(PAGE);

    const retry = page.getByRole('button', { name: 'Retry loading attachment-1.png' });
    await expect(retry).toBeEnabled();
    await expect(retry).toHaveCSS('border-top-width', '1px');
    await expect(retry).toHaveCSS(
      'border-top-color',
      theme === 'dark' ? 'rgb(108, 108, 106)' : 'rgb(125, 125, 123)',
    );
    await expect(retry).toHaveCSS(
      'background-color',
      theme === 'dark' ? 'rgb(37, 37, 37)' : 'rgb(230, 230, 228)',
    );
    await testInfo.attach(`failed-attachment-${theme}`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });
}

async function serveImages(page: Page, requested: string[] = []) {
  await page.route(
    (url) => url.pathname.startsWith('/attachments/'),
    (route) => {
      requested.push(new URL(route.request().url()).pathname);
      return route.fulfill({
        contentType: 'image/png',
        body: PNG,
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    },
  );
}

async function stageUploads(page: Page) {
  const staged: Array<{ targetType: string; filename: string }> = [];
  let retry = false;
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'POST, PUT, OPTIONS',
  };
  await page.route(
    (url) => url.pathname === '/graphql',
    (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const { query, variables } = route.request().postDataJSON();
      if (query.includes('prepareAttachmentUpload')) {
        staged.push({ targetType: variables.targetType, filename: variables.filename });
        return route.fulfill({
          headers,
          json: {
            data: {
              prepareAttachmentUpload: {
                uploadId: variables.filename,
                uploadUrl: `${E2E_ORIGIN}/staged/${variables.filename}`,
                requiredHeaders: { contentType: variables.mimeType },
              },
            },
          },
        });
      }
      if (query.includes('deleteAttachment')) {
        return route.fulfill({ headers, json: { data: { deleteAttachment: true } } });
      }
      return route.fulfill({
        headers,
        json: { data: { finalizeAttachmentUpload: { id: 'uploaded-' + variables.uploadId } } },
      });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith('/staged/'),
    (route) => {
      if (route.request().url().endsWith('/retry.log') && !retry) {
        retry = true;
        return route.fulfill({ status: 503 });
      }
      return route.fulfill({ status: 200 });
    },
  );
  return staged;
}

test('drops files on a project, keeps failures local, and retries only retryable files', async ({
  page,
}) => {
  await serveImages(page);
  const staged = await stageUploads(page);
  await page.goto(PAGE);
  const heading = page.getByRole('button', { name: 'Attachments 5' });
  await heading.click();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');

  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    for (const file of ['server.log', 'retry.log', 'unsupported.docx']) {
      data.items.add(new File(['hello'], file));
    }
    return data;
  });
  const title = page.getByRole('heading', { name: 'Project screenshots' });
  await title.dispatchEvent('dragenter', { dataTransfer: transfer });
  await expect(page.getByText('Drop to attach 3 files')).toBeVisible();
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  const comment = page.getByRole('textbox', { name: 'New comment' });
  await comment.dispatchEvent('dragenter', { dataTransfer: transfer });
  await title.dispatchEvent('dragleave', { dataTransfer: transfer });
  await expect(page.getByText('To your comment')).toBeVisible();
  await title.dispatchEvent('dragenter', { dataTransfer: transfer });
  await comment.dispatchEvent('dragleave', { dataTransfer: transfer });
  await expect(page.getByText('To Project screenshots')).toBeVisible();

  await title.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(page.getByTestId('attachment-uploaded-server.log')).toBeVisible();
  await expect(page.getByText('Could not send the file.', { exact: true })).toBeVisible();
  await expect(
    page.getByText(/unsupported\.docx isn't a type Orca takes/, { exact: false }).first(),
  ).toBeVisible();
  expect(staged).toEqual(
    expect.arrayContaining([
      { targetType: 'PROJECT', filename: 'server.log' },
      { targetType: 'PROJECT', filename: 'retry.log' },
    ]),
  );
  expect(staged).toHaveLength(2);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByTestId('attachment-uploaded-retry.log')).toBeVisible();
  await expect(page.getByText('2 files attached')).toBeAttached();

  await page
    .getByLabel('Attach files', { exact: true })
    .first()
    .setInputFiles({
      name: 'picked.log',
      mimeType: 'text/plain',
      buffer: Buffer.from('chosen'),
    });
  await expect(page.getByTestId('attachment-uploaded-picked.log')).toBeVisible();
});

test('drops into a comment draft and cancels navigation on unrelated pages', async ({ page }) => {
  const staged = await stageUploads(page);
  await serveImages(page);
  await page.goto(PAGE);
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['hello'], 'comment.log'));
    data.items.add(new File(['x'], 'bad.exe'));
    data.items.add(new File(['x'], 'bad.docx'));
    return data;
  });
  const comment = page.getByRole('textbox', { name: 'New comment' });
  await comment.dispatchEvent('dragenter', { dataTransfer: transfer });
  await expect(page.getByText('To your comment')).toBeVisible();
  await comment.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(page.getByRole('button', { name: 'Remove comment.log' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'bad.exe' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'bad.docx' })).toBeVisible();
  expect(staged).toEqual([]);

  await page.goto(PAGE + '?variant=other');
  expect(
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['hello'], 'unhandled.log'));
      return document.querySelector('main')!.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        }),
      );
    }),
  ).toBe(false);
  expect(staged).toEqual([]);
});

test('keeps document upload progress above a long gallery on a phone', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await serveImages(page);
  await stageUploads(page);
  let finishPut!: () => void;
  const pendingPut = new Promise<void>((resolve) => {
    finishPut = resolve;
  });
  await page.route(`${E2E_ORIGIN}/staged/new.txt`, async (route) => {
    await pendingPut;
    await route.fulfill({ status: 200 });
  });
  await page.goto(PAGE + '?variant=many');
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['a'], 'new.txt'));
    return data;
  });
  const title = page.getByRole('heading', { name: 'Project screenshots' });
  try {
    await title.dispatchEvent('dragenter', { dataTransfer: transfer });
    await expect(page.locator('.attachment-drop-slot').first()).toBeInViewport();
    await title.dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.getByRole('progressbar', { name: 'Uploading new.txt' })).toBeInViewport();
    await testInfo.attach('document-upload-above-gallery', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  } finally {
    finishPut();
  }
  const row = page.getByTestId('attachment-uploaded-new.txt');
  await expect(row.getByRole('button', { name: 'Download new.txt' })).toBeAttached();
  await expect(row).not.toBeInViewport();
});

test('holds original image requests until near the viewport and remembers collapse on reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  const requested: string[] = [];
  await serveImages(page, requested);
  await page.goto(PAGE + '?variant=many');
  await expect(page.getByRole('img', { name: 'Screenshot 1.png' })).toBeVisible();
  expect(requested.length).toBeLessThan(30);
  await expect(page.getByRole('img', { name: 'Screenshot 30.png' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Screenshot 30.png' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('img', { name: 'Screenshot 30.png' })).toBeVisible();

  const heading = page.getByRole('button', { name: 'Attachments 30' });
  await heading.focus();
  await page.keyboard.press('Space');
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  requested.length = 0;
  await page.reload();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Open Screenshot 1.png' })).toHaveCount(0);
  expect(requested).toEqual([]);
});

test('opens the file menu, keeps or removes the file, and navigates the viewer by keyboard', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await stageUploads(page);
  await serveImages(page);
  await page.goto(PAGE);

  const first = page.getByRole('button', { name: 'Open attachment-1.png' });
  await first.focus();
  await page.keyboard.press('Enter');
  const viewer = page.getByRole('dialog');
  await expect(viewer).toHaveAccessibleName('attachment-1.png');
  await expect(viewer.getByText('1 of 3')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(viewer).toHaveAccessibleName('attachment-2.gif');
  await expect(viewer.getByText('2 of 3')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(first).toBeFocused();

  const menu = page.getByRole('button', { name: 'Actions for attachment-1.png' });
  await menu.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(`${E2E_ORIGIN}/_attachments/shot`);

  await menu.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const keep = page.getByRole('button', { name: 'Keep' });
  await expect(page.getByRole('group', { name: 'Remove for everyone?' })).toBeVisible();
  await expect(keep).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(first).toHaveCount(0);
});

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`attachment gallery and drop feedback at ${width}px in ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await serveImages(page);
      await page.goto(PAGE);
      await expect(page.getByRole('img', { name: 'attachment-1.png' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await testInfo.attach(`attachments-${width}-${theme}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      const transfer = await page.evaluateHandle(() => {
        const data = new DataTransfer();
        data.items.add(new File(['hello'], 'sample.log'));
        return data;
      });
      await page
        .getByRole('heading', { name: 'Project screenshots' })
        .dispatchEvent('dragenter', { dataTransfer: transfer });
      await expect(page.getByText('Drop to attach 1 file')).toBeVisible();
      await expect(page.locator('.attachment-drop-slot')).toHaveCSS('animation-name', 'none');
      await testInfo.attach(`attachment-drop-${width}-${theme}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.keyboard.press('Escape');
      await expect(page.getByText('Drop to attach 1 file')).toHaveCount(0);
    });
  }
}
