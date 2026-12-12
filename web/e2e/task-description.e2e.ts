import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';
import { description } from './task-description/description.js';

/** The top edge of the line that holds `text`, in CSS pixels. */
function lineTop(container: Locator, text: string) {
  return container.evaluate((root, needle) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(needle) ?? -1;
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + 1);
      return range.getBoundingClientRect().top;
    }
    throw new Error(`"${needle}" is not on the page`);
  }, text);
}

for (const theme of ['light', 'dark'] as const) {
  test(`a description keeps its line breaks, rendered and raw, in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${E2E_ORIGIN}/e2e/task-description/`);
    const rendered = page.getByTestId('markdown-renderer');
    await expect(rendered).toBeVisible();

    // Lines that a single newline separates start on lines of their own.
    const fields = ['Question:', 'Kind: choose', 'Blocks:', 'The open findings:', 'Decides:'];
    const tops = await Promise.all(fields.map((field) => lineTop(rendered, field)));
    for (let i = 1; i < tops.length; i++) expect(tops[i]).toBeGreaterThan(tops[i - 1]);

    // Headings look like headings, and list items show their numbers and bullets.
    const fontSize = (locator: Locator) =>
      locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const answer = rendered.getByRole('heading', { level: 2, name: 'Answer' });
    expect(await fontSize(answer)).toBeGreaterThan(await fontSize(rendered.locator('p').first()));
    for (const list of [rendered.locator('ol'), rendered.locator('ul').first()]) {
      expect(await list.evaluate((el) => getComputedStyle(el).listStyleType)).not.toBe('none');
    }
    await testInfo.attach(`rendered-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // The raw editor shows the text exactly as stored, one line per line.
    await rendered.click();
    const editor = page.getByRole('textbox');
    await expect(editor).toHaveValue(description);
    expect(await editor.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('pre-wrap');
    // It grows to fit the text, so every line shows without scrolling.
    expect(await editor.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await testInfo.attach(`raw-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // Saving an edit keeps every newline the author wrote.
    await editor.press('End');
    await editor.pressSequentially('- 2026-12-12 13:00 [Kyle] Picked A.');
    await editor.press('ControlOrMeta+Enter');
    const saved = await page.evaluate(() => window.savedDescriptions);
    expect(saved).toEqual([`${description}- 2026-12-12 13:00 [Kyle] Picked A.`]);
  });
}
