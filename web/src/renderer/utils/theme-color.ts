import { onColorSchemeChange } from './color-scheme.js';

/**
 * Keeps the page's theme-color, which some phone browsers paint their status
 * bar and toolbar with, at the page background. index.html starts it at the
 * system's light or dark; this follows the theme the app actually shows,
 * which Orca's appearance setting can override. Returns a function that
 * stops following changes.
 */
export function followThemeColor(): () => void {
  const update = () => {
    const surface = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      meta.content = surface;
    }
  };
  update();
  return onColorSchemeChange(update);
}
