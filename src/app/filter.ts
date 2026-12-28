import type { Pane } from "@/control/store"
export type Findable = {
  group: string
  label: string
  detail?: string
  /** Extra words to match. */
  terms?: string
  /** Also matched, but only shown when the search is for them. */
  asides?: string[]
  /** It stands in its own group as well, so a search leaves this one out. */
  again?: boolean
  /** The detail ends in a note, which gets only the room the name leaves. */
  noted?: boolean
}

/**
 * In lower case and without accents, so that “muller” finds “Müller”. Wide letters from an input method
 * count as the usual ones. In Japanese a mark makes another letter, so it stays; the Arabic stretch goes.
 */
const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/.[\u3099\u309a]/gu, (letter) => letter.normalize("NFC"))
    .replace(/\p{Mn}|\u0640/gu, "")
    .toLowerCase()

/** A part of a text, from one place up to another. */
export type Range = [from: number, to: number]

/** Where the letters are, if they are all there, in this order, starting with the first. */
function inOrder(text: string, letters: string): Range[] | null {
  const wanted = [...letters]
  const ranges: Range[] = []
  let at = 0
  for (const letter of text) {
    if (letter === wanted[ranges.length]) ranges.push([at, at + letter.length])
    at += letter.length
  }
  return text.startsWith(wanted[0]) && ranges.length === wanted.length ? ranges : null
}

/** What fits, if a word starts with what was typed, but for one letter that is wrong, too many, missing or swapped with the next. */
function withSlip(word: string, typed: string): Range[] | null {
  let at = 0
  while (at < typed.length && typed[at] === word[at]) at++
  const goesOn = (from: number, to: number): Range[] | null => (word.startsWith(typed.slice(from), to) ? [[0, at], [to, to + typed.length - from]] : null)
  const swapped = typed[at] === word[at + 1] && typed[at + 1] === word[at]
  if (swapped && goesOn(at + 2, at + 2)) return [[0, typed.length]]
  return goesOn(at + 1, at + 1) ?? goesOn(at + 1, at) ?? goesOn(at, at + 1)
}

const partsOf = (label: string) => [...label.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map(({ 0: part, index }) => ({ part, index }))

/** What fits, if each word starts a word of the name with one slip at most. */
function slipped(label: string, words: string[]): Range[] | null {
  const parts = partsOf(label)
  const found = words.map((word) => {
    for (const { part, index } of parts) {
      const fits: Range[] | null = word.length >= 4 ? withSlip(part, word) : part.startsWith(word) ? [[0, word.length]] : null
      if (fits) return fits.map(([from, to]): Range => [index + from, index + to])
    }
    return null
  })
  return found.includes(null) ? null : found.flatMap((ranges) => ranges ?? [])
}

/** Where a word is in a name: at the start of a word in it if it can be. */
const placeOf = (label: string, word: string) => partsOf(label).find(({ part }) => part.startsWith(word))?.index ?? label.indexOf(word)

/** Lower is better: the whole name, its start, the start of a word in it, inside a word, and not in the name at all. */
function rankOf(label: string, phrase: string, words: string[]): number {
  if (label === phrase) return 0
  if (label.startsWith(phrase)) return 1
  const places = words.map((word) => {
    if (!label.includes(word)) return 4
    return partsOf(label).some(({ part }) => part.startsWith(word)) || label.startsWith(word) ? 2 : 3
  })
  return Math.max(...places)
}

const textOf = ({ label, group, detail, terms }: Findable) => plain(`${label} ${group} ${detail ?? ""} ${terms ?? ""}`)

/** The item with the asides in sight that a word was only found in. */
function withAsides<Item extends Findable>(item: Item, words: string[]): Item {
  const text = textOf(item)
  const missing = words.filter((word) => !text.includes(word))
  const found = item.asides?.filter((aside) => missing.some((word) => plain(aside).includes(word))) ?? []
  return found.length === 0 ? item : { ...item, detail: [item.detail, ...found].filter(Boolean).join(", ") }
}

const wordsIn = (query: string) => plain(query).split(/\s+/).filter(Boolean)

function hasAll(item: Findable, words: string[]): boolean {
  const text = `${textOf(item)} ${plain(item.asides?.join(" ") ?? "")}`
  return words.every((word) => text.includes(word))
}

/** The items that match every word, the best first. Without any, those whose names only miss some letters, and then those with one slip. */
export function filterItems<Item extends Findable>(items: Item[], query: string): Item[] {
  const words = wordsIn(query)
  if (words.length === 0) return items
  const once = items.filter(({ again }) => !again)
  const letters = words.join("")
  let matching = once.filter((item) => hasAll(item, words))
  if (matching.length === 0 && letters.length > 2) matching = once.filter(({ label }) => inOrder(plain(label), letters))
  if (matching.length === 0) matching = once.filter(({ label }) => slipped(plain(label), words))
  const phrase = words.join(" ")
  const ranks = new Map(matching.map((item) => [item, rankOf(plain(item.label), phrase, words)]))
  const rank = (item: Item) => ranks.get(item) ?? 0
  // Groups stay together, led by the one with the best match.
  const best = new Map<string, number>()
  for (const item of matching) best.set(item.group, Math.min(best.get(item.group) ?? Number.POSITIVE_INFINITY, rank(item)))
  const order = [...best.keys()].sort((a, b) => (best.get(a) ?? 0) - (best.get(b) ?? 0))
  return order.flatMap((group) => matching.filter((item) => item.group === group).sort((a, b) => rank(a) - rank(b))).map((item) => withAsides(item, words))
}

const LETTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** The smallest parts a mark may cover. The letters of an Arabic word are joined, so it stays whole. */
const unitsOf = (text: string) =>
  text.split(/(\p{Script_Extensions=Arabic}+)/u).flatMap((run, index) => (index % 2 ? [run] : Array.from(LETTERS.segment(run), ({ segment }) => segment)))

/** The same ranges in the text as it is written, where a letter may be longer or shorter than its plain form. */
function asWritten(text: string, ranges: Range[]): Range[] {
  const marks: Range[] = []
  if (ranges.length === 0) return marks
  let at = 0
  let plainAt = 0
  for (const unit of unitsOf(text)) {
    const plainEnd = plainAt + plain(unit).length
    if (ranges.some(([from, to]) => from < plainEnd && to > plainAt)) {
      const last = marks.at(-1)
      if (last?.[1] === at) last[1] += unit.length
      else marks.push([at, at + unit.length])
    }
    at += unit.length
    plainAt = plainEnd
  }
  return marks
}

/** The letters that a search found in an item: in its name, and beside it only what the name doesn't have. */
export function marksOf(item: Findable, query: string): { label: Range[]; detail: Range[] } {
  const words = wordsIn(query)
  const label = plain(item.label)
  if (!hasAll(item, words)) {
    const letters = words.join("")
    const found = (letters.length > 2 && inOrder(label, letters)) || slipped(label, words)
    return { label: asWritten(item.label, found ?? []), detail: [] }
  }
  const written = item.detail ?? ""
  const detail = plain(written)
  const find = (text: string, those: string[]) => those.map((word): Range => [placeOf(text, word), placeOf(text, word) + word.length])
  return {
    label: asWritten(item.label, find(label, words.filter((word) => label.includes(word)))),
    detail: asWritten(written, find(detail, words.filter((word) => !label.includes(word) && detail.includes(word)))),
  }
}

/** The list with these first, in a group of their own. They stay in their old one, where they are looked for. */
export function withLastUsed<Item extends Findable & { id: string }>(items: Item[], used: string[]): Item[] {
  const first = used.flatMap((id) => items.find((item) => item.id === id) ?? [])
  return [...first.map((item) => ({ ...item, id: `last-${item.id}`, group: "Last used", again: true })), ...items]
}

/** The pane of a tab that a search was for, unless it was for the tab itself or the pane in use. */
export function paneSought(name: string, panes: { id: string; title: string }[], active: string, query: string): string | undefined {
  const found = filterItems([{ id: active, title: name }, ...panes].map(({ id, title }) => ({ id, group: "", label: title })), query)
  return found.some(({ id }) => id === active) ? undefined : found[0]?.id
}

type Inside = { title: string; server: string | null; cwd: string | null }

/** The server a pane is on, or else its folder. */
export function placeIn({ server, cwd }: Omit<Inside, "title">, home: string): string | null {
  return server ?? (cwd !== null && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd)
}

const unique = (names: (string | null)[]) => [...new Set(names)].filter((name) => name !== null)

type State = { state: Pane["state"]; commandRunning: boolean; failed: number | null }

/** How the panes of a tab are doing, in a few words. */
export function tabNote(panes: State[], inUse: boolean): string {
  const failed = panes.find((pane) => pane.failed !== null)?.failed
  const state = panes.some((pane) => pane.state === "ended")
    ? "Ended"
    : panes.some((pane) => pane.state === "connecting")
      ? "Connecting"
      : panes.some((pane) => pane.commandRunning)
        ? "Running"
        : failed != null && `Exit code ${failed}`
  return [inUse && "In use", state].filter(Boolean).join(", ")
}

/**
 * What a tab shows beside its name: what tells its panes apart, its server, or the folder when another tab has the same name.
 * Tabs of one name also show their `note`.
 */
export function describeTabs(tabs: { label: string; panes: Inside[]; note?: string }[], home: string): Pick<Findable, "detail" | "asides" | "noted">[] {
  const places = tabs.map(({ panes }) => unique(panes.map((pane) => placeIn(pane, home))))
  const about = tabs.map(({ label, panes }, index): Pick<Findable, "detail" | "asides"> => {
    const titles = unique(panes.map(({ title }) => title))
    const asides = titles.filter((title) => !label.includes(title))
    const differing = [titles, places[index]].find((names) => names.length > 1)
    if (differing) return { detail: `${panes.length} panes: ${differing.join(", ")}`, asides: differing === titles ? [] : asides }
    const [place] = places[index]
    const remote = panes.some(({ server }) => server !== null)
    if (!place || (remote ? label.includes(place) : label.endsWith(place))) return { asides }
    const hasTwin = tabs.some((other, at) => at !== index && other.label === label && places[at][0] !== place)
    return remote || hasTwin ? { detail: place, asides } : { asides: unique([...asides, place]) }
  })
  return about.map((shown, index) => {
    const { label, note } = tabs[index]
    if (!note || !tabs.some((other, at) => at !== index && other.label === label)) return shown
    return { ...shown, detail: [shown.detail, note].filter(Boolean).join(", "), noted: true }
  })
}
