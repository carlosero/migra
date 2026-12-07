/** Trims and turns every run of whitespace into a single space. */
export function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Length in characters (code points), as Postgres counts them. */
export function charLength(text: string): number {
  return [...text].length
}

/**
 * Control characters (NUL included) never belong in a short text, nor the
 * invisible marks that turn it around or hide it (bidirectional overrides and
 * isolates, zero-width space, word joiner, BOM).
 */
export function hasControlCharacters(text: string): boolean {
  return /[\p{Cc}\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/u.test(text)
}

/** Whether something of it can be seen: a letter, a digit, a sign or a symbol (an emoji). */
export function hasVisibleCharacters(text: string): boolean {
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(text)
}
