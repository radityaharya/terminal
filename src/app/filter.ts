export type Findable = {
  group: string
  label: string
  detail?: string
  /** Extra words to match. */
  terms?: string
}

/** Whether the letters are all there, in this order, starting with the first. */
function hasInOrder(text: string, letters: string): boolean {
  let at = 0
  for (const letter of text) if (letter === letters[at]) at++
  return text[0] === letters[0] && at === letters.length
}

/** The items that match every word, the best first. Without any, those whose names only miss some letters. */
export function filterItems<Item extends Findable>(items: Item[], query: string): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  const exact = items.filter((item) => {
    const text = `${item.label} ${item.group} ${item.detail ?? ""} ${item.terms ?? ""}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const letters = words.join("")
  const matching = exact.length > 0 || letters.length < 3 ? exact : items.filter(({ label }) => hasInOrder(label.toLowerCase(), letters))
  const rank = (item: Item) => {
    const label = item.label.toLowerCase()
    return label.startsWith(words[0]) ? 0 : label.includes(words[0]) ? 1 : 2
  }
  // Groups stay together, led by the one with the best match.
  const best = new Map<string, number>()
  for (const item of matching) best.set(item.group, Math.min(best.get(item.group) ?? 2, rank(item)))
  const order = [...best.keys()].sort((a, b) => (best.get(a) ?? 0) - (best.get(b) ?? 0))
  return order.flatMap((group) => matching.filter((item) => item.group === group).sort((a, b) => rank(a) - rank(b)))
}
