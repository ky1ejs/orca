import type { Core, EdgeSingular } from 'cytoscape';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

/** Links are graphics the reader needs, so 3:1 against the pane (WCAG 1.4.11). */
const MIN_LINK_CONTRAST = 3;
/** Link labels are text, so 4.5:1 against their chip (WCAG 1.4.3). */
const MIN_LABEL_CONTRAST = 4.5;

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

async function openGraph(page: Page, theme: 'light' | 'dark', graph = '') {
  // Orca follows the system's light or dark mode unless set otherwise.
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(`${E2E_ORIGIN}/e2e/task-graph/${graph && `?graph=${graph}`}`);
  const canvas = page.getByTestId('task-graph-canvas');
  await expect(canvas.locator('canvas').first()).toBeAttached();
  return canvas;
}

for (const theme of ['light', 'dark'] as const) {
  test(`the graph tab draws its tasks and labelled links in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    const canvas = await openGraph(page, theme);

    // Cytoscape draws into canvases sized to its container, so a container
    // that collapses leaves a blank pane.
    const box = await canvas.boundingBox();
    expect(box?.height).toBeGreaterThan(300);

    // Count the drawn pixels on Cytoscape's canvases: the 6 tasks alone cover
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

    const links = await canvas.evaluate((container, reach) => {
      const { cy } = (container as HTMLElement & { _cyreg: { cy: Core } })._cyreg;
      const labelBoxOptions = {
        includeNodes: false,
        includeEdges: false,
        includeLabels: true,
        includeOverlays: false,
        includeUnderlays: false,
      };
      const labelBoxes = cy
        .edges()
        .map((e: EdgeSingular) => e.renderedBoundingBox(labelBoxOptions));
      const blocked = [
        ...cy.nodes().map((n) => n.renderedBoundingBox({ includeLabels: false })),
        ...labelBoxes,
      ];
      return cy.edges().map((edge: EdgeSingular, i) => {
        // The first point along the link whose window holds only the line and
        // the pane: clear of every task and every label.
        const from = edge.renderedSourceEndpoint();
        const to = edge.renderedTargetEndpoint();
        // A curved link has one control point; a straight one has none.
        const pan = cy.pan();
        const zoom = cy.zoom();
        const curve = (edge.controlPoints() as { x: number; y: number }[] | undefined)?.[0];
        const control = curve
          ? { x: curve.x * zoom + pan.x, y: curve.y * zoom + pan.y }
          : { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
        let lineAt: { x: number; y: number } | null = null;
        for (let t = 0.1; t <= 0.9 && !lineAt; t += 0.02) {
          const u = 1 - t;
          const x = u * u * from.x + 2 * u * t * control.x + t * t * to.x;
          const y = u * u * from.y + 2 * u * t * control.y + t * t * to.y;
          const clear = blocked.every(
            (b) => x + reach < b.x1 || x - reach > b.x2 || y + reach < b.y1 || y - reach > b.y2,
          );
          if (clear) lineAt = { x, y };
        }
        return {
          id: edge.id(),
          label: edge.data('label') as string,
          drawnLabel: edge.pstyle('source-label').strValue as string,
          lineAt,
          labelBox: labelBoxes[i] as Box,
        };
      });
    }, REACH_PX);

    // One link of each kind, each labelled with its kind on the canvas.
    expect(links.map((l) => l.label).sort()).toEqual(
      ['Blocks', 'Created from', 'Duplicates', 'Relates to', 'Sub-task'].sort(),
    );
    for (const link of links) expect(link.drawnLabel).toBe(link.label);

    // Each link must be drawn where Cytoscape puts it and stand out from the
    // pane, and each label must be readable on its chip.
    const screenshot = (await canvas.screenshot({ scale: 'css' })).toString('base64');
    for (const link of links) expect(link.lineAt, `${link.id} runs clear of tasks`).not.toBeNull();
    const lineContrasts = await page.evaluate(contrasts, {
      png: screenshot,
      regions: links
        .map(({ lineAt }) => lineAt!)
        .map(({ x, y }) => ({
          x1: x - REACH_PX,
          y1: y - REACH_PX,
          x2: x + REACH_PX,
          y2: y + REACH_PX,
        })),
      against: 'pane',
    });
    for (const c of lineContrasts) expect(c).toBeGreaterThanOrEqual(MIN_LINK_CONTRAST);
    const labelContrasts = await page.evaluate(contrasts, {
      png: screenshot,
      regions: links.map((l) => l.labelBox),
      against: 'region',
    });
    for (const c of labelContrasts) expect(c).toBeGreaterThanOrEqual(MIN_LABEL_CONTRAST);

    // The legend shows each kind once.
    await expect(page.getByTestId(/^task-graph-legend-/)).toHaveCount(5);

    await testInfo.attach(`graph-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

for (const graph of ['crowded', 'skip-in-row', 'fan-in-3', 'fan-in-4']) {
  test(`link labels on the ${graph} graph keep clear of each other and of the tasks`, async ({
    page,
  }, testInfo) => {
    const canvas = await openGraph(page, 'dark', graph);
    const { labels, nodes } = await placedBoxes(canvas);

    const overlaps = (a: Box, b: Box) =>
      Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) *
      Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) {
        expect(overlaps(a.box, b.box), `${a.id} and ${b.id}`).toBe(0);
      }
      for (const node of nodes) {
        expect(overlaps(a.box, node.box), `${a.id} on ${node.id}`).toBe(0);
      }
    }

    await testInfo.attach(`graph-${graph}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

/** A window wide enough to reach a dash of a dashed link. */
const REACH_PX = 6;

async function placedBoxes(canvas: Locator) {
  return canvas.evaluate((container) => {
    const { cy } = (container as HTMLElement & { _cyreg: { cy: Core } })._cyreg;
    return {
      labels: cy.edges().map((edge: EdgeSingular) => ({
        id: edge.id(),
        box: edge.renderedBoundingBox({
          includeNodes: false,
          includeEdges: false,
          includeLabels: true,
          includeOverlays: false,
          includeUnderlays: false,
        }) as Box,
      })),
      nodes: cy.nodes().map((node) => ({
        id: node.id(),
        box: node.renderedBoundingBox({ includeLabels: false, includeOverlays: false }) as Box,
      })),
    };
  });
}

/**
 * Runs in the page, which decodes the screenshot. For each region, the
 * strongest contrast between a pixel in it and a background: the pane's
 * commonest colour, or the region's own commonest colour (a label's chip).
 */
async function contrasts({
  png,
  regions,
  against,
}: {
  png: string;
  regions: Box[];
  against: 'pane' | 'region';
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
  const pixels = ({ x1, y1, x2, y2 }: Box) => {
    const out: number[] = [];
    for (let y = Math.max(0, Math.round(y1)); y <= Math.min(height - 1, Math.round(y2)); y++) {
      for (let x = Math.max(0, Math.round(x1)); x <= Math.min(width - 1, Math.round(x2)); x++) {
        out.push(rgbAt((y * width + x) * 4));
      }
    }
    return out;
  };
  const commonest = (colours: number[]) => {
    const counts = new Map<number, number>();
    for (const c of colours) counts.set(c, (counts.get(c) ?? 0) + 1);
    return [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  };

  const pane = luminance(commonest(pixels({ x1: 0, y1: 0, x2: width - 1, y2: height - 1 })));
  return regions.map((region) => {
    const colours = pixels(region);
    const background = against === 'pane' ? pane : luminance(commonest(colours));
    let strongest = 1;
    for (const colour of colours) {
      const l = luminance(colour);
      strongest = Math.max(
        strongest,
        (Math.max(l, background) + 0.05) / (Math.min(l, background) + 0.05),
      );
    }
    return strongest;
  });
}
