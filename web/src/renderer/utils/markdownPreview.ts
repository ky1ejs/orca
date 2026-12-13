/**
 * Turns a Markdown description into one line of plain text for a list card's
 * preview, so "## Goal\n- Cut the **steps**" shows as "Goal Cut the steps"
 * rather than its raw markers. The detail page renders the full Markdown; a
 * two-line preview only needs the words, so this drops the syntax with a few
 * line-level rules instead of parsing the whole document.
 */
export function markdownPreview(markdown: string): string {
  return (
    markdown
      // Fenced code block markers (the code inside stays as text).
      .replace(/^\s*(```|~~~).*$/gm, '')
      // Table separator rows like | --- | :-: |.
      .replace(/^(?=.*\|)(?=.*-)[ \t|:-]+$/gm, '')
      // Line-start markers: headings, quotes, list bullets and numbers, task boxes.
      .replace(/^\s*#{1,6}\s+/gm, '')
      .replace(/^\s*(>\s?)+/gm, '')
      .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/gm, '')
      // Horizontal rules.
      .replace(/^\s*([-*_]\s*){3,}$/gm, '')
      // Images keep their alt text, links their label.
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      // Emphasis, strikethrough and inline code markers.
      // Underscores count only at word edges, so snake_case names survive.
      .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1')
      .replace(/\*(\S(?:.*?\S)?)\*/g, '$1')
      .replace(/(^|\W)__(\S(?:.*?\S)?)__(?!\w)/g, '$1$2')
      .replace(/(^|\W)_(\S(?:.*?\S)?)_(?!\w)/g, '$1$2')
      .replace(/~~(\S(?:.*?\S)?)~~/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      // HTML tags and table cell pipes.
      .replace(/<\/?[a-zA-Z][^>]*>/g, '')
      .replace(/\s*\|\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}
