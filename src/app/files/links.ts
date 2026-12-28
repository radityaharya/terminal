/** Files that can be shown as they are meant to look. */
export const previewKind = (path: string): "markdown" | "svg" | null => (/\.(md|markdown|mdown|mkd)$/i.test(path) ? "markdown" : /\.svg$/i.test(path) ? "svg" : null)

export const svgAddress = (text: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`

/** Where an address in a document leads, for a document in `folder`. */
export type Target =
  | { type: "web"; url: string }
  | { type: "heading"; id: string }
  | { type: "file"; path: string; line: number }
  | { type: "none" }

export function targetOf(address: string, folder: string): Target {
  if (/^(https?|mailto):/i.test(address)) return { type: "web", url: address }
  if (address.startsWith("//")) return { type: "web", url: `https:${address}` }
  if (address.startsWith("#")) return { type: "heading", id: decode(address.slice(1)) }
  // Any other scheme.
  if (!address || /^[a-z][a-z0-9+.-]*:/i.test(address)) return { type: "none" }
  const [, path, hash = ""] = /^([^#?]*)(?:\?[^#]*)?(?:#(.*))?$/s.exec(address) ?? []
  if (!path) return { type: "none" }
  const whole = decode(path)
  return { type: "file", path: join(whole.startsWith("/") ? "" : folder, whole), line: Number(/^L(\d+)/.exec(hash)?.[1] ?? 1) }
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

function join(folder: string, path: string): string {
  const parts: string[] = []
  for (const part of `${folder}/${path}`.split("/")) {
    if (part === "..") parts.pop()
    else if (part && part !== ".") parts.push(part)
  }
  return `/${parts.join("/")}`
}

/** The name a link gives a heading, as the large code hosts make it. */
export const headingId = (text: string) => text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-")

/** What a diagram's error says, in a line. */
export function mistakeIn(error: unknown): string {
  const lines = (error instanceof Error ? error.message : String(error)).split("\n")
  const line = /\bline (\d+)/i.exec(lines[0])?.[1]
  const what = lines.findLast((each) => /^(Expecting|Lexical|No diagram)/.test(each)) ?? (line ? "" : lines[0])
  const short = what.length > 160 ? `${what.slice(0, 160)}…` : what
  return `This diagram has a mistake${line ? ` in line ${line}` : ""}${short ? `: ${short}` : "."}`
}
