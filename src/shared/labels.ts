// Labels: free, of the household, for what crosses topics («acá», «urgente»).
import { LABEL_MAX_LENGTH, LABELS_MAX } from './task'
import { collapse, plainText, truncate } from './text'

/** «Acá», «aca», «ACÁ» and «a cá» are one label: plainText without spaces. */
export function labelKey(label: string): string {
  return plainText(label).replaceAll(' ', '')
}

/**
 * Each label once (by labelKey) in the first form seen, as given; those without
 * a letter or digit (an empty key) are left out. No limit: the household's labels.
 */
export function uniqueLabels(labels: Iterable<string>): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const label of labels) {
    const key = labelKey(label)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    unique.push(label)
  }
  return unique
}

/**
 * Clean labels for a task: strip a leading «#», collapse spaces, cut to
 * LABEL_MAX_LENGTH characters (code points, trimmed), drop the empty ones and
 * the repeated ones (same labelKey; the first written wins), use the exact
 * form of an existing household label with the same key, keep the first LABELS_MAX.
 *
 * Empty means without a letter or digit (an empty key): «!!!» could not be told
 * apart from «???», so neither is kept.
 */
export function cleanLabels(input: readonly string[], existing: readonly string[] = []): string[] {
  return cleanLabelsWith(input, labelForms(existing))
}

/**
 * The household's labels by their labelKey, in the form first written (as
 * uniqueLabels). Built once, it serves cleanLabelsWith for many tasks.
 */
export function labelForms(labels: Iterable<string>): Map<string, string> {
  const forms = new Map<string, string>()
  for (const label of labels) {
    const key = labelKey(label)
    if (key !== '' && !forms.has(key)) forms.set(key, label)
  }
  return forms
}

/** cleanLabels, with the household's forms already worked out (see labelForms). */
export function cleanLabelsWith(
  input: readonly string[],
  forms: ReadonlyMap<string, string>,
): string[] {
  const seen = new Set<string>()
  const labels: string[] = []
  for (const written of input) {
    if (labels.length === LABELS_MAX) break
    const label = truncate(collapse(written).replace(/^#+/, '').trim(), LABEL_MAX_LENGTH)
    const key = labelKey(label)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    labels.push(forms.get(key) ?? label)
  }
  return labels
}
