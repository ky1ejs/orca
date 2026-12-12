import type { Core } from 'cytoscape';
import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

/** Links are graphics the reader needs, so 3:1 against the pane (WCAG 1.4.11). */
const MIN_LINK_CONTRAST = 3;

for (const theme of ['light', 'dark'] as const) {
  test(`the graph tab draws its tasks and links in ${theme} mode`, async ({ page }, testInfo) => {
    // Orca follows the system's light or dark mode unless set otherwise.
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${E2E_ORIGIN}/e2e/task-graph/`);
    const canvas = page.getByTestId('task-graph-canvas');
    await expect(canvas.locator('canvas').first()).toBeAttached();

    // Cytoscape draws into canvases sized to its container, so a container
    // that collapses leaves a blank pane.
    const box = await canvas.boundingBox();
    expect(box?.height).toBeGreaterThan(300);

    // Count the drawn pixels on Cytoscape's canvases: the 4 tasks alone cover
    // far more than this.
    await expect
      .poll(() =>
        canvas.evaluate((container) =>
          [...container.querySelectorAll('canvas')].reduce((drawn, c) => {
            const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
            for (let i = 3; i < data.length; i += 4) if (data[i] > 0) drawn++;
            return drawn;
          }, 0),
        ),
      )
      .toBeGreaterThan(20_000);

    // Each link must be drawn where Cytoscape puts it, and stand out from the
    // pane: the strongest contrast near its midpoint, against the pane's
    // commonest colour, which is its background.
    const midpoints = await canvas.evaluate((container) => {
      const { cy } = (container as HTMLElement & { _cyreg: { cy: Core } })._cyreg;
      return cy.edges().map((edge) => edge.renderedMidpoint());
    });
    expect(midpoints).toHaveLength(3);
    const screenshot = await canvas.screenshot({ scale: 'css' });
    const contrasts = await page.evaluate(linkContrasts, {
      png: screenshot.toString('base64'),
      midpoints,
    });
    for (const contrast of contrasts) expect(contrast).toBeGreaterThanOrEqual(MIN_LINK_CONTRAST);

    await testInfo.attach(`graph-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

/** Runs in the page, which decodes the screenshot. */
async function linkContrasts({
  png,
  midpoints,
}: {
  png: string;
  midpoints: { x: number; y: number }[];
}): Promise<number[]> {
  const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, bitmap.width, bitmap.height);

  const rgbAt = (i: number) => (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
  const luminance = (rgb: number) => {
    const [r, g, b] = [16, 8, 0].map((shift) => {
      const c = ((rgb >> shift) & 255) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) counts.set(rgbAt(i), (counts.get(rgbAt(i)) ?? 0) + 1);
  const background = luminance([...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0]);

  // A window wide enough to reach a dash of a dashed link.
  const REACH_PX = 6;
  return midpoints.map(({ x, y }) => {
    let strongest = 1;
    for (let dy = -REACH_PX; dy <= REACH_PX; dy++) {
      for (let dx = -REACH_PX; dx <= REACH_PX; dx++) {
        const px = Math.round(x) + dx;
        const py = Math.round(y) + dy;
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        const l = luminance(rgbAt((py * width + px) * 4));
        strongest = Math.max(
          strongest,
          (Math.max(l, background) + 0.05) / (Math.min(l, background) + 0.05),
        );
      }
    }
    return strongest;
  });
}
