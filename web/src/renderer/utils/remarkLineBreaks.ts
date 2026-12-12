import type { Root, Text, PhrasingContent } from 'mdast';
import type { VisitorResult } from 'unist-util-visit';
import { visit } from 'unist-util-visit';

/**
 * Remark plugin that keeps a single line break as a line break.
 *
 * CommonMark joins lines that a single newline separates into one paragraph,
 * so "Kind: choose\nBlocks: …" renders as one run of text. Task descriptions
 * are often written line by line (by people and by agents), so each newline
 * inside a paragraph becomes a `break` node, as GitHub does for comments.
 * Code is left alone: inline code and code blocks aren't text nodes.
 */
export function remarkLineBreaks() {
  return (tree: Root) => {
    visit(tree, 'text', (node: Text, index, parent): VisitorResult => {
      if (!parent || index === undefined || !node.value.includes('\n')) return;

      const children: PhrasingContent[] = [];
      node.value.split(/\r?\n/).forEach((line, i) => {
        if (i > 0) children.push({ type: 'break' });
        if (line) children.push({ type: 'text', value: line });
      });

      parent.children.splice(index, 1, ...children);
      return index + children.length;
    });
  };
}
