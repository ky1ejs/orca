const DISPLAY_ID_REGEX = /([A-Z][A-Z0-9]+(?:-[A-Z][A-Z0-9]+)*)-(\d+)/gi;

/**
 * A whole display ID: an upper-cased workspace slug (letters, digits and
 * hyphens), a hyphen and the task number. Looser than DISPLAY_ID_REGEX, which
 * only finds IDs in free text, so every real task ID passes.
 */
const WHOLE_DISPLAY_ID = /^[A-Z0-9][A-Z0-9-]*[A-Z0-9]-\d+$/i;

export function isDisplayId(value: string): boolean {
  return WHOLE_DISPLAY_ID.test(value);
}

interface DisplayId {
  slug: string;
  number: number;
}

export function extractDisplayIds(text: string): DisplayId[] {
  const seen = new Set<string>();
  const results: DisplayId[] = [];

  for (const match of text.matchAll(DISPLAY_ID_REGEX)) {
    const slug = match[1].toUpperCase();
    const num = parseInt(match[2], 10);
    const key = `${slug}-${num}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push({ slug, number: num });
    }
  }

  return results;
}
