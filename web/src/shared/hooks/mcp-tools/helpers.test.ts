import { describe, expect, it } from 'vitest';
import { UNTRUSTED_TASK_NOTICE, flagExternalTasks, textAttachmentPage } from './helpers.js';

describe('flagExternalTasks', () => {
  it('flags external tasks at any depth and leaves the rest alone', () => {
    const input = {
      id: 't1',
      isExternal: true,
      relationships: [
        { relatedTask: { id: 't2', isExternal: true } },
        { relatedTask: { id: 't3', isExternal: false } },
      ],
      project: null,
    };

    const output = flagExternalTasks(input);

    expect(output).toEqual({
      id: 't1',
      isExternal: true,
      untrustedNotice: UNTRUSTED_TASK_NOTICE,
      relationships: [
        { relatedTask: { id: 't2', isExternal: true, untrustedNotice: UNTRUSTED_TASK_NOTICE } },
        { relatedTask: { id: 't3', isExternal: false } },
      ],
      project: null,
    });
    expect(input).not.toHaveProperty('untrustedNotice');
  });

  it('handles arrays, primitives and null', () => {
    expect(flagExternalTasks([{ isExternal: true }])).toEqual([
      { isExternal: true, untrustedNotice: UNTRUSTED_TASK_NOTICE },
    ]);
    expect(flagExternalTasks(null)).toBeNull();
    expect(flagExternalTasks('text')).toBe('text');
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
