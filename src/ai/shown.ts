/** How what an agent does is put into words. */
import type { ToolItem } from "./session"

export const inside = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`)

export const atHome = (path: string, home: string) => (home && inside(path, home) ? `~${path.slice(home.length)}` : path)

const relative = (path: string, folder: string) => (path !== folder && inside(path, folder) ? path.slice(folder.length).replace(/^\//, "") : path)

const VERBS: Record<string, string> = { read: "Read", edit: "Edit", delete: "Delete", move: "Move", search: "Search", execute: "Run", fetch: "Fetch" }

export function toolWords(tool: ToolItem, folder: string, home = ""): { verb: string; what: string; outside: boolean } {
  const paths = [...new Set([...tool.paths, ...tool.diffs.map((diff) => diff.path)])]
  const word = (key: string) => (typeof tool.input[key] === "string" ? (tool.input[key] as string) : "")
  const command = tool.kind === "execute" ? word("command") : ""
  const path = word("path") || word("filePath")
  // A command's location is only the folder it runs in.
  const named = tool.kind === "execute" ? [] : paths.length ? paths : path ? [path] : []
  const what = command || named.map((path) => atHome(relative(path, folder), home)).join(", ") || word("pattern") || word("url") || word("query") || word("description") || tool.title
  const outside = paths.some((path) => path.startsWith("/") && !inside(path, folder))
  if (tool.title === "question") return { verb: "Ask you", what: "", outside: false }
  const verb = VERBS[tool.kind] ?? (tool.title === what ? "Use" : tool.title || "Use")
  return { verb, what, outside }
}
