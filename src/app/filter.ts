export type Findable = {
  group: string
  label: string
  detail?: string
  /** Extra words to match. */
  terms?: string
}

/** In lower case and without accents, so that “muller” finds “Müller”. */
const plain = (text: string) => text.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase()

/** Whether the letters are all there, in this order, starting with the first. */
function hasInOrder(text: string, letters: string): boolean {
  let at = 0
  for (const letter of text) if (letter === letters[at]) at++
  return text[0] === letters[0] && at === letters.length
}

/** Lower is better: the whole name, its start, the start of a word in it, inside a word, and not in the name at all. */
function rankOf(label: string, phrase: string, words: string[]): number {
  if (label === phrase) return 0
  if (label.startsWith(phrase)) return 1
  const places = words.map((word) => {
    if (!label.includes(word)) return 4
    return label.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(word)) || label.startsWith(word) ? 2 : 3
  })
  return Math.max(...places)
}

/** The items that match every word, the best first. Without any, those whose names only miss some letters. */
export function filterItems<Item extends Findable>(items: Item[], query: string): Item[] {
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  const exact = items.filter((item) => {
    const text = plain(`${item.label} ${item.group} ${item.detail ?? ""} ${item.terms ?? ""}`)
    return words.every((word) => text.includes(word))
  })
  const letters = words.join("")
  const matching = exact.length > 0 || letters.length < 3 ? exact : items.filter(({ label }) => hasInOrder(plain(label), letters))
  const phrase = words.join(" ")
  const rank = ({ label }: Item) => rankOf(plain(label), phrase, words)
  // Groups stay together, led by the one with the best match.
  const best = new Map<string, number>()
  for (const item of matching) best.set(item.group, Math.min(best.get(item.group) ?? Number.POSITIVE_INFINITY, rank(item)))
  const order = [...best.keys()].sort((a, b) => (best.get(a) ?? 0) - (best.get(b) ?? 0))
  return order.flatMap((group) => matching.filter((item) => item.group === group).sort((a, b) => rank(a) - rank(b)))
}
