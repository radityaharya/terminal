import { builtInLink, type ILinkProvider, logicalLines, type Terminal } from "ghostty-web"
import { candidatesIn, longestOf } from "./paths"

/** Makes links of the paths that lead to a file. Only the row under the pointer is ever looked at. */
export function fileLinks(
  terminal: Pick<Terminal, "buffer">,
  find: (names: string[]) => Promise<(string | null)[]>,
  open: (path: string, line: number, column: number, event: MouseEvent) => void,
): ILinkProvider {
  return {
    // Rows count from 1 here, as do the columns of a range.
    provideLinks(y, callback) {
      const row = y - 1
      const found = [...logicalLines(terminal as unknown as Parameters<typeof logicalLines>[0], row)].flatMap((line) => {
        return (
          candidatesIn(line.text)
            // A line too long to be read whole may have lost part of a name at either end.
            .filter(({ index, length }) => !(line.clippedStart && index === 0) && !(line.clippedEnd && index + length === line.text.length))
            .map((candidate) => ({ ...candidate, range: line.range(candidate.index, candidate.length) }))
            .filter(({ range }) => range.start.y <= row && range.end.y >= row)
        )
      })
      if (found.length === 0) return callback(undefined)
      const names = [...new Set(found.map(({ path }) => path))]
      find(names).then(
        (paths) => {
          const leads = new Map(names.map((name, index) => [name, paths[index]]))
          const files = longestOf(found.filter(({ path }) => leads.get(path)))
          callback(
            files.map(({ path, line, column, range: { start, end } }) =>
              builtInLink({
                text: leads.get(path)!,
                range: { start: { x: start.x + 1, y: start.y + 1 }, end: { x: end.x + 1, y: end.y + 1 } },
                activate: (event: MouseEvent) => open(leads.get(path)!, line, column, event),
              }),
            ),
          )
        },
        () => callback(undefined),
      )
    },
  }
}
