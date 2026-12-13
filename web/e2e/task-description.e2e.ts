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
    // A browser attached over CDP keeps one page across tests, so reset the
    // size this test changes below.
    await page.setViewportSize({ width: 1100, height: 900 });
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

    // Text and list markers stand out from the card in this theme: 4.5:1 for
    // text, 3:1 for markers (WCAG 1.4.3 and 1.4.11).
    const contrasts = await rendered.evaluate(textContrasts);
    expect(contrasts.heading).toBeGreaterThanOrEqual(4.5);
    expect(contrasts.paragraph).toBeGreaterThanOrEqual(4.5);
    expect(contrasts.marker).toBeGreaterThanOrEqual(3);

    // Only what the author wrote shows: no backticks around inline code and
    // no quote marks around a blockquote.
    const added = await rendered.evaluate((root) =>
      ['code', 'blockquote p'].flatMap((selector) =>
        ['::before', '::after'].map(
          (pseudo) => getComputedStyle(root.querySelector(selector)!, pseudo).content,
        ),
      ),
    );
    expect(added.every((content) => content === 'none' || content === 'normal')).toBe(true);

    await testInfo.attach(`rendered-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // The raw editor shows the text exactly as stored, one line per line.
    // Near the top: a long description is collapsed, so its middle may be cut off.
    await rendered.click({ position: { x: 10, y: 10 } });
    const editor = page.getByRole('textbox');
    await expect(editor).toHaveValue(description);
    expect(await editor.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('pre-wrap');
    // It grows to fit the text, so every line shows without scrolling.
    expect(await editor.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await testInfo.attach(`raw-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // Typing doesn't move the page, even when it is scrolled to the bottom
    // with the caret in view.
    await page.setViewportSize({ width: 1100, height: 600 });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const scrolledTo = await page.evaluate(() => window.scrollY);
    expect(scrolledTo).toBeGreaterThan(0);
    await editor.press('End');
    await editor.pressSequentially('- 2026-12-12 13:00 [Kyle] Picked A.');
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolledTo);

    // Saving an edit keeps every newline the author wrote.
    await editor.press('ControlOrMeta+Enter');
    const saved = await page.evaluate(() => window.savedDescriptions);
    expect(saved).toEqual([`${description}- 2026-12-12 13:00 [Kyle] Picked A.`]);
  });
}

/**
 * Runs in the page. Contrast of the heading, a paragraph and a list marker
 * against the description card, with the card's translucent background laid
 * over the page's. Colours go through a canvas, which turns any CSS colour
 * into sRGB bytes.
 */
function textContrasts(root: Element) {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (color: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: a / 255 };
  };
  const over = (top: ReturnType<typeof rgba>, below: ReturnType<typeof rgba>) => ({
    r: top.r * top.a + below.r * (1 - top.a),
    g: top.g * top.a + below.g * (1 - top.a),
    b: top.b * top.a + below.b * (1 - top.a),
    a: 1,
  });
  const luminance = ({ r, g, b }: ReturnType<typeof rgba>) => {
    const channel = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (fg: ReturnType<typeof rgba>, bg: ReturnType<typeof rgba>) => {
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  const page = rgba(getComputedStyle(document.body).backgroundColor);
  const cardElement = root.closest('[data-testid="task-description"]')!;
  const card = over(rgba(getComputedStyle(cardElement).backgroundColor), page);
  const colorOf = (el: Element, pseudo?: string) =>
    over(rgba(getComputedStyle(el, pseudo).color), card);
  return {
    heading: contrast(colorOf(root.querySelector('h2')!), card),
    paragraph: contrast(colorOf(root.querySelector('p')!), card),
    marker: contrast(colorOf(root.querySelector('li')!, '::marker'), card),
  };
}
