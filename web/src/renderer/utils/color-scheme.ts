/**
 * Calls `onChange` when light or dark mode changes, whether it comes from the
 * system or from the class Orca's appearance setting puts on <html>. Returns
 * a function that stops listening.
 */
export function onColorSchemeChange(onChange: () => void): () => void {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  query.addEventListener('change', onChange);
  const classObserver = new MutationObserver(onChange);
  classObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  });
  return () => {
    query.removeEventListener('change', onChange);
    classObserver.disconnect();
  };
}
