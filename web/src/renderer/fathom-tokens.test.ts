import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./fathom.css', import.meta.url), 'utf8');

function themeBlock(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\s*\\}`));
  if (!match) throw new Error(`${selector} theme is not in fathom.css`);
  return match[1];
}

function token(block: string, name: string): string {
  const match = block.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, 'i'));
  if (!match) throw new Error(`--${name} is not in theme block`);
  return match[1].toLowerCase();
}

const dark = themeBlock(':root');
const mediaLight = themeBlock(':root:not(.dark)');
const forcedLight = themeBlock(':root.light');

describe('Fathom redesign tokens', () => {
  it('sets the dark and light values in all three theme blocks', () => {
    const expected = {
      dark: {
        'surface-band': '#1c1c1c',
        'fg-secondary': '#c9c9c7',
        'fg-muted': '#a3a3a0',
        edge: '#363635',
        'edge-subtle': '#252525',
        'edge-control': '#6c6c6a',
        'permission-edge': '#5c3a1c',
        'warning-text': '#fbbf24',
      },
      light: {
        'surface-band': '#ffffff',
        'fg-secondary': '#363635',
        edge: '#c9c9c7',
        'edge-subtle': '#e6e6e4',
        'edge-control': '#7d7d7b',
        'permission-edge': '#fdba74',
        'warning-text': '#854d0e',
      },
    };

    for (const [name, value] of Object.entries(expected.dark)) {
      expect(token(dark, name), `dark --${name}`).toBe(value);
    }
    for (const [name, value] of Object.entries(expected.light)) {
      expect(token(mediaLight, name), `media light --${name}`).toBe(value);
      expect(token(forcedLight, name), `forced light --${name}`).toBe(value);
    }
  });

  it('registers every new token as a Tailwind color', () => {
    for (const name of ['surface-band', 'fg-secondary', 'edge-control', 'permission-edge']) {
      expect(css).toContain(`--color-${name}: var(--${name});`);
    }
  });

  it('uses one keyboard-only focus ring utility', () => {
    expect(css).toContain('.focus-ring {');
    expect(css).toContain(
      '@apply focus-visible:outline-2 focus-visible:outline-info focus-visible:outline-offset-2;',
    );
    expect(css).not.toContain('.focus-ring-offset');
  });
});
