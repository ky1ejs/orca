/** Finds the unsafe controls and bidi formatting characters Orca rejects in text. */
export function unsafeTextCharacter(text: string): string | undefined {
  // C0 controls except tab, LF and CR, DEL, C1 controls and bidi overrides/isolates.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/.exec(
    text,
  )?.[0];
}
