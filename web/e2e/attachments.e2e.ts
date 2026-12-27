import { readFile } from 'node:fs/promises';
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
    await expect(page.getByRole('button', { name: `Download ${filename}` })).toHaveText('Download');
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
