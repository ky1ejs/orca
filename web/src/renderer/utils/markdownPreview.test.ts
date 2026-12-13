import { describe, expect, it } from 'vitest';
import { markdownPreview } from './markdownPreview.js';

describe('markdownPreview', () => {
  it('drops heading, list and emphasis markers', () => {
    expect(markdownPreview('## Goal\n\nCut the **steps** to _ship_.\n\n- one\n- two')).toBe(
      'Goal Cut the steps to ship. one two',
    );
  });

  it('keeps link labels and image alt text, not their addresses', () => {
    expect(markdownPreview('See [the doc](https://example.com) ![diagram](a.png)')).toBe(
      'See the doc diagram',
    );
  });

  it('drops quote, numbered list, task box and code markers', () => {
    expect(
      markdownPreview(
        '> note\n1. first\n- [x] done\n- [ ] todo\n```ts\nconst a = 1;\n```\nrun `bun test`',
      ),
    ).toBe('note first done todo const a = 1; run bun test');
  });

  it('leaves snake_case names and plain text alone', () => {
    expect(markdownPreview('Rename my_var_name in a_b')).toBe('Rename my_var_name in a_b');
    expect(markdownPreview('Plain words only')).toBe('Plain words only');
  });

  it('flattens tables and drops rules and HTML tags', () => {
    expect(markdownPreview('| A | B |\n| --- | :-: |\n| 1 | 2 |\n\n---\n<b>bold</b>')).toBe(
      'A B 1 2 bold',
    );
  });
});
