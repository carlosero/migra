import { plainText } from '../text'
import {
  NEUTRAL,
  SELLING,
  SMALL_WORDS,
  THING_TOPICS,
  THINGS,
  type ThingTopic,
  VERB_TOPICS,
  VERBS,
  type VerbTopic,
} from './dictionary'
import { DEFAULT_TOPIC, type TopicId } from './index'

/** What a word or a phrase of the dictionary says about a title. */
type Meaning =
  | { kind: 'selling' }
  | { kind: 'thing'; topic: ThingTopic }
  | { kind: 'verb'; topic: VerbTopic }
  | { kind: 'neutral' }

/** The entries of a dictionary list, written as «a, b, c». */
export function dictionaryEntries(list: string): string[] {
  return list
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

const SMALL = new Set(dictionaryEntries(SMALL_WORDS))

/** The words that count, as plainText gives them and without the small ones. */
function contentWords(text: string): string[] {
  return plainText(text)
    .split(' ')
    .filter((word) => word !== '' && !SMALL.has(word))
}

/** How an entry is compared: «Cuenta de la luz» → «cuenta luz». Empty when it is only small words. */
export function entryKey(entry: string): string {
  return contentWords(entry).join(' ')
}

/**
 * The forms a written word can have in singular, the word itself first:
 * «perros» → perro, «papeles» → papel, «luces» → luz, «babies» → baby,
 * «shelves» → shelf. A word of up to 3 letters stays as it is («gas»,
 * «mes»), and «es» only goes after the endings that take it (ciudad-es,
 * papel-es, camion-es, doctor-es, mes-es, box-es, ley-es, couch-es, dish-es):
 * «cortes» never gives «cort», nor «gasas» «gas».
 */
export function singularForms(word: string): string[] {
  if (word.length < 4 || !word.endsWith('s')) return [word]
  const forms = [word, word.slice(0, -1)]
  const stem = word.slice(0, -3)
  if (word.endsWith('ces')) forms.push(`${stem}z`)
  else if (word.endsWith('ies')) forms.push(`${stem}y`)
  else if (word.endsWith('ves')) forms.push(`${stem}f`, `${stem}fe`)
  else if (/(?:[dlnrsxy]|ch|sh)es$/.test(word)) forms.push(word.slice(0, -2))
  return forms
}

interface Index {
  /** Single words, by their singular. */
  words: Map<string, Meaning>
  /** Phrases, by their words without the small ones («cuenta luz»). */
  phrases: Map<string, Meaning>
  /** Every word the dictionary uses, also inside phrases. */
  known: Set<string>
  /** The most words in a phrase. */
  longest: number
}

function buildIndex(): Index {
  const index: Index = { words: new Map(), phrases: new Map(), known: new Set(), longest: 1 }
  const add = (list: string, meaning: Meaning) => {
    for (const entry of dictionaryEntries(list)) {
      const words = contentWords(entry)
      if (words.length === 0) continue
      for (const word of words) index.known.add(word)
      if (words.length === 1) {
        index.words.set(words.join(' '), meaning)
      } else {
        index.phrases.set(words.join(' '), meaning)
        index.longest = Math.max(index.longest, words.length)
      }
    }
  }
  add(SELLING, { kind: 'selling' })
  for (const topic of THING_TOPICS) add(THINGS[topic], { kind: 'thing', topic })
  for (const topic of VERB_TOPICS) add(VERBS[topic], { kind: 'verb', topic })
  add(NEUTRAL, { kind: 'neutral' })
  return index
}

// Built once, when the module loads.
const INDEX = buildIndex()

/** The form of a word the dictionary knows («pasajes» → pasaje), or the word itself. */
function knownForm(word: string): string {
  return singularForms(word).find((form) => INDEX.known.has(form)) ?? word
}

/** The longest phrase that starts at `start`, with how many words it takes. */
function phraseAt(words: readonly string[], start: number): [Meaning, number] | undefined {
  for (let length = Math.min(INDEX.longest, words.length - start); length > 1; length--) {
    const meaning = INDEX.phrases.get(words.slice(start, start + length).join(' '))
    if (meaning) return [meaning, length]
  }
  return undefined
}

/** What a title says, from left to right: the longest phrase at each word, or the word alone. */
function meanings(title: string): Meaning[] {
  const words = contentWords(title).map(knownForm)
  const found: Meaning[] = []
  let i = 0
  while (i < words.length) {
    const phrase = phraseAt(words, i)
    if (phrase) {
      found.push(phrase[0])
      i += phrase[1]
      continue
    }
    const meaning = INDEX.words.get(words[i] ?? '')
    if (meaning) found.push(meaning)
    i += 1
  }
  return found
}

/**
 * The topic of a title, by the dictionary alone (no AI, nothing outside):
 * (1) getting rid of something is Ventas; (2) otherwise, the thing of the
 * topic that wins: Mascotas › Salud › Viaje › Envíos › Legal › Dinero › Casa
 * › Compras, a known phrase counting as one thing, except that sending what
 * is bought is an Envío («Enviar los muebles»); (3) otherwise a generic
 * verb: enviar → Envíos, cancelar → Casa, comprar → Compras; (4) Otros.
 */
export function classify(title: string): TopicId {
  const found = meanings(title)
  if (found.some((meaning) => meaning.kind === 'selling')) return 'selling'
  const things = new Set<TopicId>()
  const verbs = new Set<TopicId>()
  for (const meaning of found) {
    if (meaning.kind === 'thing') things.add(meaning.topic)
    else if (meaning.kind === 'verb') verbs.add(meaning.topic)
  }
  const thing = THING_TOPICS.find((topic) => things.has(topic))
  if (thing === 'shopping' && verbs.has('shipping')) return 'shipping'
  return thing ?? VERB_TOPICS.find((topic) => verbs.has(topic)) ?? DEFAULT_TOPIC
}
