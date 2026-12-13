import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./fathom.css', import.meta.url), 'utf8');

function zIndex(name: string): number {
  const match = css.match(new RegExp(`--z-index-${name}:\\s*(\\d+);`));
  if (!match) throw new Error(`--z-index-${name} is not in fathom.css`);
  return Number(match[1]);
}

describe('z-index tokens', () => {
  // A menu opened from the sticky header or over the sticky terminal must
  // draw on top of both, and every dialog above any menu.
  it('stack each layer above the one before it', () => {
    const order = ['sticky', 'dropdown', 'modal-backdrop', 'modal', 'tooltip', 'toast'];
    const values = order.map(zIndex);
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(new Set(values).size).toBe(values.length);
  });
});
