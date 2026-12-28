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

/** Whether the letters are all there, in this order, starting with the first. */
function hasInOrder(text: string, letters: string): boolean {
  const wanted = [...letters]
  let at = 0
  for (const letter of text) if (letter === wanted[at]) at++
  return text.startsWith(wanted[0]) && at === wanted.length
}

/** Whether a word starts with what was typed, but for one letter that is wrong, too many, missing or swapped with the next. */
function startsWithSlip(word: string, typed: string): boolean {
  let at = 0
  while (at < typed.length && typed[at] === word[at]) at++
  const goesOn = (from: number, to: number) => word.startsWith(typed.slice(from), to)
  const swapped = typed[at] === word[at + 1] && typed[at + 1] === word[at]
  return goesOn(at + 1, at + 1) || goesOn(at + 1, at) || goesOn(at, at + 1) || (swapped && goesOn(at + 2, at + 2))
}

const wordsOf = (label: string) => label.split(/[^\p{L}\p{M}\p{N}]+/u)

/** Lower is better: the whole name, its start, the start of a word in it, inside a word, and not in the name at all. */
function rankOf(label: string, phrase: string, words: string[]): number {
  if (label === phrase) return 0
  if (label.startsWith(phrase)) return 1
  const places = words.map((word) => {
    if (!label.includes(word)) return 4
    return wordsOf(label).some((part) => part.startsWith(word)) || label.startsWith(word) ? 2 : 3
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

/** The items that match every word, the best first. Without any, those whose names only miss some letters, and then those with one slip. */
export function filterItems<Item extends Findable>(items: Item[], query: string): Item[] {
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  const once = items.filter(({ again }) => !again)
  const exact = once.filter((item) => {
    const text = `${textOf(item)} ${plain(item.asides?.join(" ") ?? "")}`
    return words.every((word) => text.includes(word))
  })
  const letters = words.join("")
  const slipped = (label: string) => words.every((word) => wordsOf(label).some((part) => (word.length < 4 ? part.startsWith(word) : startsWithSlip(part, word))))
  let matching = exact
  if (matching.length === 0 && letters.length > 2) matching = once.filter(({ label }) => hasInOrder(plain(label), letters))
  if (matching.length === 0) matching = once.filter(({ label }) => slipped(plain(label)))
  const phrase = words.join(" ")
  const ranks = new Map(matching.map((item) => [item, rankOf(plain(item.label), phrase, words)]))
  const rank = (item: Item) => ranks.get(item) ?? 0
  // Groups stay together, led by the one with the best match.
  const best = new Map<string, number>()
  for (const item of matching) best.set(item.group, Math.min(best.get(item.group) ?? Number.POSITIVE_INFINITY, rank(item)))
  const order = [...best.keys()].sort((a, b) => (best.get(a) ?? 0) - (best.get(b) ?? 0))
  return order.flatMap((group) => matching.filter((item) => item.group === group).sort((a, b) => rank(a) - rank(b))).map((item) => withAsides(item, words))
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

/** What a tab shows beside its name: what tells its panes apart, its server, or the folder when another tab has the same name. */
export function describeTabs(tabs: { label: string; panes: Inside[] }[], home: string): Pick<Findable, "detail" | "asides">[] {
  const places = tabs.map(({ panes }) => unique(panes.map((pane) => placeIn(pane, home))))
  return tabs.map(({ label, panes }, index) => {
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
}
