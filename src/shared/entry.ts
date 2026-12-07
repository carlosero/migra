// How «Añadir…» is read: one task per line.
import { cleanTitle } from './task'
import { titleKey } from './text'

/** A bullet or a box at the start of a line: «-», «*», «•», «–», «1.», «1)», «[ ]», «[x]». */
const BULLET = /^\s*(?:[-*•–]\s+|\d{1,3}[.)]\s+|\[[ xX]?\]\s*)/

function withoutBullets(line: string): string {
  let text = line
  // «- [ ] Algo»: a bullet and a box.
  for (let i = 0; i < 2; i++) text = text.replace(BULLET, '')
  return text
}

/** The titles written, one per line, clean; lines without a letter or digit are left out. */
export function splitEntries(text: string): string[] {
  return text
    .split(/\r\n?|\n/)
    .map((line) => cleanTitle(withoutBullets(line)))
    .filter((title) => titleKey(title).length > 0)
}
