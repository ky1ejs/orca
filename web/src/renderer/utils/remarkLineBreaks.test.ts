import { describe, expect, it } from 'vitest';
import { remarkLineBreaks } from './remarkLineBreaks.js';
import type { Root, Paragraph } from 'mdast';

function paragraph(...children: Paragraph['children']): Root {
  return { type: 'root', children: [{ type: 'paragraph', children }] };
}

function transform(tree: Root): Paragraph['children'] {
  remarkLineBreaks()(tree);
  return (tree.children[0] as Paragraph).children;
}

describe('remarkLineBreaks', () => {
  it('turns each newline in a paragraph into a break', () => {
    expect(
      transform(paragraph({ type: 'text', value: 'Kind: choose\nBlocks: PR 15\nDecides: Kyle' })),
    ).toEqual([
      { type: 'text', value: 'Kind: choose' },
      { type: 'break' },
      { type: 'text', value: 'Blocks: PR 15' },
      { type: 'break' },
      { type: 'text', value: 'Decides: Kyle' },
    ]);
  });

  it('treats a Windows line ending as one break', () => {
    expect(transform(paragraph({ type: 'text', value: 'a\r\nb' }))).toEqual([
      { type: 'text', value: 'a' },
      { type: 'break' },
      { type: 'text', value: 'b' },
    ]);
  });

  it('keeps the text around other inline nodes', () => {
    expect(
      transform(
        paragraph(
          { type: 'text', value: 'See ' },
          { type: 'strong', children: [{ type: 'text', value: 'this' }] },
          { type: 'text', value: '\nnext line' },
        ),
      ),
    ).toEqual([
      { type: 'text', value: 'See ' },
      { type: 'strong', children: [{ type: 'text', value: 'this' }] },
      { type: 'break' },
      { type: 'text', value: 'next line' },
    ]);
  });

  it('leaves text without newlines and inline code alone', () => {
    const children: Paragraph['children'] = [
      { type: 'text', value: 'one line' },
      { type: 'inlineCode', value: 'a\nb' },
    ];
    expect(transform(paragraph(...children))).toEqual(children);
  });
});
