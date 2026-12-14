import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const PAGE = `${E2E_ORIGIN}/e2e/attachments/`;
// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const LOG = 'launch ok\nfeed: empty\n';

test('a screenshot shows as a thumbnail and a log downloads as a file', async ({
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
      return id === 'shot'
        ? route.fulfill({ contentType: 'image/png', headers, body: PNG })
        : route.fulfill({
            contentType: 'text/plain; charset=utf-8',
            headers: {
              ...headers,
              'Content-Disposition': 'attachment; filename="attachment-2.txt"',
            },
            body: LOG,
          });
    },
  );
  await page.goto(PAGE);

  const thumbnail = page.getByRole('img', { name: 'attachment-1.png' });
  await expect(thumbnail).toHaveAttribute('src', /^blob:/);
  expect(await thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  const row = page.getByTestId('attachment-log');
  await expect(row).toContainText('attachment-2.txt');
  await expect(row).toContainText('23 B');
  // The log is fetched only when asked for, and never shown as an image.
  expect(requested).toEqual(['shot']);
  await expect(page.getByRole('img', { name: 'attachment-2.txt' })).toHaveCount(0);
  await testInfo.attach('attachments', { body: await page.screenshot(), contentType: 'image/png' });

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download attachment-2.txt' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('attachment-2.txt');
  expect(await readFile(await download.path(), 'utf8')).toBe(LOG);
  // Saving the file leaves the page where it was.
  expect(page.url()).toBe(PAGE);
  await expect(page.getByRole('button', { name: 'Download attachment-2.txt' })).toHaveText(
    'Download',
  );
});
