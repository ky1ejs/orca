/** The origin of an http(s) address, or null when it is unset, not a URL or another scheme. */
export function httpOrigin(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    const url = new URL(address);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The web app's origin, from `ORCA_APP_URL`, or null when that is unset or not
 * http(s). The one place that reads it: every link to the web app, in emails
 * and on the task link page, starts from here.
 */
export function webAppOrigin(): string | null {
  return httpOrigin(process.env.ORCA_APP_URL);
}
