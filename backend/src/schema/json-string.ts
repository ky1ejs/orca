/** PostgreSQL JSONB cannot represent NUL or unpaired UTF-16 surrogates. */
export function isDatabaseJsonString(value: string): boolean {
  // The Unicode flag treats a valid surrogate pair as one code point.
  return !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value);
}
