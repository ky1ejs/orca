import { describe, expect, it } from 'vitest';
import { TEXT_PAGE_DEFAULT_BYTES, textAttachmentPage } from './helpers.js';

const byteLength = (text: string) => new TextEncoder().encode(text).length;

describe('textAttachmentPage', () => {
  it('returns a short file whole', () => {
    expect(textAttachmentPage('one\ntwo\n', {})).toEqual({
      text: 'one\ntwo\n',
      note: 'The whole file follows (8 bytes).',
    });
  });

  it('returns the end of a long file by default, from a whole line', () => {
    const log = Array.from({ length: 1000 }, (_, i) => `line ${i} ${'·'.repeat(40)}\n`).join('');
    const page = textAttachmentPage(log, {});
    expect(byteLength(page.text)).toBeLessThanOrEqual(TEXT_PAGE_DEFAULT_BYTES);
    expect(log.endsWith(page.text)).toBe(true);
    expect(page.text).toMatch(/^line \d+ /);
    const start = byteLength(log) - byteLength(page.text);
    expect(page.note).toBe(
      `Bytes ${start} to ${byteLength(log)} of ${byteLength(log)} follow, the end of the file, where a log's newest lines are. ` +
        `For earlier text, call again with offset ${start - TEXT_PAGE_DEFAULT_BYTES} and maxBytes ${TEXT_PAGE_DEFAULT_BYTES}.`,
    );
  });

  it('never splits a character, at either end', () => {
    // Each ✓ is 3 bytes, so bytes 4 and 11 fall inside one.
    const page = textAttachmentPage('✓✓✓✓', { offset: 4, maxBytes: 7 });
    expect(page.text).toBe('✓');
    expect(page.note).toBe(
      'Bytes 6 to 9 of 12 follow. For earlier text, call again with offset 0 and maxBytes 6. For later text, call again with offset 9.',
    );
  });

  it('keeps a page inside one long line when it has no line break', () => {
    const page = textAttachmentPage('x'.repeat(100), { maxBytes: 10 });
    expect(page.text).toBe('x'.repeat(10));
  });

  it('returns nothing past the end of the file', () => {
    expect(textAttachmentPage('abc', { offset: 10 }).text).toBe('');
  });
});

describe('textAttachmentPage with a maxBytes smaller than a character', () => {
  // ✓ is 3 bytes, é 2 and 😀 4.
  const text = 'a✓é😀b\n✓';
  const total = new TextEncoder().encode(text).length;
  const range = (note: string) =>
    note
      .match(/Bytes (\d+) to (\d+)/)!
      .slice(1)
      .map(Number);
  const later = (note: string) => note.match(/For later text, call again with offset (\d+)\./);
  const earlier = (note: string) =>
    note.match(/For earlier text, call again with offset (\d+) and maxBytes (\d+)\./);

  it('returns the whole character, from an offset and from the end', () => {
    expect(textAttachmentPage('✓✓✓✓', { offset: 0, maxBytes: 2 })).toEqual({
      text: '✓',
      note: 'Bytes 0 to 3 of 12 follow. For later text, call again with offset 3.',
    });
    expect(textAttachmentPage('✓✓✓✓', { maxBytes: 2 }).note).toBe(
      "Bytes 9 to 12 of 12 follow, the end of the file, where a log's newest lines are. For earlier text, call again with offset 7 and maxBytes 2.",
    );
    // Offset 7 falls inside the third ✓, which ends where the last page began.
    expect(textAttachmentPage('✓✓✓✓', { offset: 7, maxBytes: 2 }).text).toBe('✓');
  });

  it.each([1, 2, 3, 4])('reads a whole file forwards with maxBytes %i', (maxBytes) => {
    let read = '';
    let offset = 0;
    while (offset < total) {
      const page = textAttachmentPage(text, { offset, maxBytes });
      expect(page.text).not.toBe('');
      read += page.text;
      const next = later(page.note);
      if (!next) break;
      expect(Number(next[1])).toBeGreaterThan(offset);
      offset = Number(next[1]);
    }
    expect(read).toBe(text);
  });

  it.each([1, 2, 3, 4])('reads a whole file backwards with maxBytes %i', (maxBytes) => {
    let page = textAttachmentPage(text, { maxBytes });
    let read = page.text;
    for (let link = earlier(page.note); link; link = earlier(page.note)) {
      const [start] = range(page.note);
      page = textAttachmentPage(text, { offset: Number(link[1]), maxBytes: Number(link[2]) });
      expect(page.text).not.toBe('');
      const [previousStart, previousEnd] = range(page.note);
      expect(previousEnd).toBe(start);
      expect(previousStart).toBeLessThan(start);
      read = page.text + read;
    }
    expect(read).toBe(text);
  });
});
