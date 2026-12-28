import { type FileRef, fileName, folderOf } from "@/control/files"
import { filterItems, marksOf, placeIn } from "../filter"

export type FileIn = FileRef & { pane: string }

/** The file a search was for, by its name, and not for the tab by its own. */
export function fileSought(label: string, files: FileIn[], query: string): FileIn | undefined {
  if (!query.trim() || filterItems([{ group: "", label }], query).length > 0) return undefined
  const named = files.map((file) => ({ file, group: "", label: fileName(file.path), terms: `${file.path} ${file.server ?? ""}` }))
  return filterItems(named, query).find((item) => marksOf(item, query).label.length > 0)?.file
}

/** Where a file is, for the row that leads to it. */
export function whereIs({ path, server }: FileRef, home: string): string {
  const folder = folderOf(path) ?? ""
  return server === null ? (placeIn({ server, cwd: folder }, home) ?? "") : `${server}, ${folder}`
}
