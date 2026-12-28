// Preserves the Auth contract: non-string values become empty, never coerced.
export function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
