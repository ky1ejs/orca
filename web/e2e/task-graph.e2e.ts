import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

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

    // Count the drawn pixels on Cytoscape's canvases: 4 tasks and 3 links
    // cover far more than this.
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

    await testInfo.attach(`graph-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}
