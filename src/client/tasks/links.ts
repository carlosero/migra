// The links written in a task's notes, to open them from its sheet. Only
// http and https: nothing else in the notes ever becomes a link, and the
// notes are never read as HTML.

export interface NoteLink {
  href: string
  /** What is shown: the address as written, without «https://». */
  text: string
}

const ADDRESS = /https?:\/\/[^\s<>"«»“”]+/giu

/** Signs that end the sentence rather than the address: «mira https://acá.example.» */
const CLOSING = ".,;:!?'’)]}"

function count(text: string, char: string): number {
  return text.split(char).length - 1
}

/** The address without the signs that follow it in the sentence. */
function trimEnd(address: string): string {
  let end = address.length
  while (end > 0) {
    const last = address[end - 1] ?? ''
    if (!CLOSING.includes(last)) break
    const opening = last === ')' ? '(' : last === ']' ? '[' : last === '}' ? '{' : null
    // A bracket that closes one opened in the address is part of it (Wikipedia).
    if (opening && count(address.slice(0, end), opening) >= count(address.slice(0, end), last)) {
      break
    }
    end--
  }
  return address.slice(0, end)
}

/** The http and https links in the notes, in order and each once. */
export function noteLinks(notes: string, max = 20): NoteLink[] {
  const links: NoteLink[] = []
  const seen = new Set<string>()
  for (const match of notes.matchAll(ADDRESS)) {
    const written = trimEnd(match[0])
    let url: URL
    try {
      url = new URL(written)
    } catch {
      continue
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) continue
    if (seen.has(url.href)) continue
    seen.add(url.href)
    links.push({ href: url.href, text: written.replace(/^https?:\/\//i, '') })
    if (links.length >= max) break
  }
  return links
}
