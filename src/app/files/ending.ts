/** What ends the lines, or null when more than one thing does. */
export function endingOf(text: string): "\n" | "\r\n" | "\r" | null {
  const found = new Set(text.match(/\r\n|\r|\n/g))
  if (found.size > 1) return null
  return (found.values().next().value as "\n" | "\r\n" | "\r" | undefined) ?? "\n"
}
