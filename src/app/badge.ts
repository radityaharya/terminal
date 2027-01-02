/** What a server is known by at a glance. The phone app makes the same letters and colours from a name. */

/** “w1” for web-01, “dp” for db-primary, “na” for nas and “40” for 192.0.2.40. */
export function lettersOf(name: string): string {
  const words = (name.toLowerCase().match(/[\p{L}\p{Nd}]+/gu) ?? []).map((word) => [...word])
  if (words.length === 0) return "··"
  const [first] = words
  const last = words[words.length - 1]
  const isNumber = (word: string[]) => word.every((letter) => /\p{Nd}/u.test(letter))
  if (words.every(isNumber)) return last.slice(-2).join("")
  if (isNumber(last)) return first[0] + last[last.length - 1]
  return words.length > 1 ? first[0] + words[1][0] : first.slice(0, 2).join("")
}

/** Red, yellow, green, cyan, blue and magenta of the terminal. */
const ACCENTS = [1, 3, 2, 6, 4, 5]

/** Which of the terminal's colours a server without one of its own gets. web-01 and web-02 share theirs. */
export function accentOf(name: string): number {
  const family = name.toLowerCase().split(/\p{Nd}/u)[0].replace(/[-_. ]+$/, "")
  let hash = 0
  for (let index = 0; index < family.length; index++) hash = (Math.imul(hash, 31) + family.charCodeAt(index)) | 0
  return ACCENTS[((hash % ACCENTS.length) + ACCENTS.length) % ACCENTS.length]
}
