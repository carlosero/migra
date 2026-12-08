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

/** Lowercase, without accents or signs, single spaces: «¡Pasaportes, ya!» → «pasaportes ya». */
export function plainText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * When two titles are the same task: «Sacar el pasaporte» and «sacar el
 * PASAPORTE.» Two pending tasks of a household never share it. Empty when the
 * title has no letters or digits.
 */
export function titleKey(title: string): string {
  return plainText(title)
}

/** The first letter in capitals: «vender el carro» → «Vender el carro». */
export function capitalize(text: string): string {
  const first = text.codePointAt(0)
  if (first === undefined) return text
  const letter = String.fromCodePoint(first)
  return letter.toUpperCase() + text.slice(letter.length)
}

/** At most `max` characters (code points), without cutting one in half. */
export function truncate(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : chars.slice(0, max).join('').trimEnd()
}

/**
 * `extra` as a paragraph of its own at the end of `text`, after a blank line
 * (or alone, if `text` is empty): «añade a las notas», «añade al contexto».
 */
export function appendParagraph(text: string, extra: string): string {
  const head = text.trimEnd()
  const tail = extra.trim()
  if (!tail) return head
  return head ? `${head}\n\n${tail}` : tail
}
