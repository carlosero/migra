/** Trims and turns every run of whitespace into a single space. */
export function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Length in characters (code points), as Postgres counts them. */
export function charLength(text: string): number {
  return [...text].length
}

/** Control characters (NUL included) never belong in a short text. */
export function hasControlCharacters(text: string): boolean {
  return /\p{Cc}/u.test(text)
}
