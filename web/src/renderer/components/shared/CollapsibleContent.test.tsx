// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  COLLAPSED_HEIGHT_REM,
  CollapsibleContent,
  MIN_HIDDEN_REM,
  shouldCollapse,
} from './CollapsibleContent.js';

describe('shouldCollapse', () => {
  const limit = COLLAPSED_HEIGHT_REM.wide;

  it('leaves content that fits, or would hide only a line or two, open', () => {
    expect(shouldCollapse(limit * 16, 16, limit)).toBe(false);
    expect(shouldCollapse((limit + MIN_HIDDEN_REM) * 16, 16, limit)).toBe(false);
  });

  it('collapses content that would hide more than that', () => {
    expect(shouldCollapse((limit + MIN_HIDDEN_REM) * 16 + 1, 16, limit)).toBe(true);
  });

  it('scales with the root font size', () => {
    const height = (limit + MIN_HIDDEN_REM) * 16 + 1;
    expect(shouldCollapse(height, 20, limit)).toBe(false);
  });

  it('collapses sooner on a narrow screen', () => {
    const height = (COLLAPSED_HEIGHT_REM.narrow + MIN_HIDDEN_REM) * 16 + 1;
    expect(shouldCollapse(height, 16, COLLAPSED_HEIGHT_REM.narrow)).toBe(true);
    expect(shouldCollapse(height, 16, COLLAPSED_HEIGHT_REM.wide)).toBe(false);
  });
});

// jsdom has no layout, so every element reports this height.
let contentHeight = 0;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => contentHeight);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const frame = () => screen.getByTestId('collapsible-content');

describe('CollapsibleContent', () => {
  it('shows short content in full, with no button', () => {
    contentHeight = 100;
    render(<CollapsibleContent>Short</CollapsibleContent>);
    expect(frame().dataset.collapsed).toBe('false');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('collapses long content and opens and closes it with the button', () => {
    contentHeight = 2000;
    render(<CollapsibleContent>Long</CollapsibleContent>);
    expect(frame().dataset.collapsed).toBe('true');
    // jsdom's screen is 1024px wide, so the wider limit applies.
    expect(frame().style.maxHeight).toBe(`${COLLAPSED_HEIGHT_REM.wide}rem`);

    const more = screen.getByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.getAttribute('aria-controls')).toBe(frame().id);
    fireEvent.click(more);
    expect(frame().dataset.collapsed).toBe('false');
    expect(frame().style.maxHeight).toBe('');

    const less = screen.getByRole('button', { name: 'Show less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(less);
    expect(frame().dataset.collapsed).toBe('true');
  });

  it('uses the shorter limit on a narrow screen', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    contentHeight = 2000;
    render(<CollapsibleContent>Long</CollapsibleContent>);
    expect(frame().style.maxHeight).toBe(`${COLLAPSED_HEIGHT_REM.narrow}rem`);
  });

  it('follows expanded when it is given, and reports presses', () => {
    contentHeight = 2000;
    const onExpandedChange = vi.fn();
    const { rerender } = render(
      <CollapsibleContent expanded={false} onExpandedChange={onExpandedChange}>
        Long
      </CollapsibleContent>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(onExpandedChange).toHaveBeenCalledWith(true);

    rerender(
      <CollapsibleContent expanded onExpandedChange={onExpandedChange}>
        Long
      </CollapsibleContent>,
    );
    expect(frame().dataset.collapsed).toBe('false');
  });
});
