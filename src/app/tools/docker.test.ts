import { expect, test } from "bun:test"
import type { DockerContainer, DockerState } from "@/ipc/bindings"
import { doing, LogBook, nowOf, rowsOf, sizeOf } from "./docker"

const container = (name: string, more: Partial<DockerContainer> = {}): DockerContainer => ({
  id: `id-${name}`, name, image: "birch:1", state: "running", status: "Up 3 minutes", ports: [], project: null, service: null, ...more,
})
const state = (more: Partial<DockerState>): DockerState => ({ containers: [], images: [], volumes: [], networks: [], ...more })

test("containers are grouped by project, and the rest come last", () => {
  const lists = state({ containers: [container("alone"), container("web", { project: "forest", state: "exited", status: "Exited (0) 2 hours ago" }), container("db", { project: "forest" })] })
  const rows = rowsOf(lists, "container", "")
  expect(rows.map(({ name }) => name)).toEqual(["forest", "web", "db", "Not in a project", "alone"])
  expect(rows[0]).toMatchObject({ project: "forest", up: true, down: true })
  // A project's own actions still mean all of it when only one container matches.
  expect(rowsOf(lists, "container", "db")).toMatchObject([{ name: "forest", down: true }, { name: "db" }])
  expect(rowsOf(lists, "container", "stopped").map(({ name }) => name)).toEqual(["forest", "web"])
  expect(rowsOf(lists, "container", "nothing")).toEqual([])
})

test("an open log goes on in the container that took the name", () => {
  const old = container("web")
  const renamed = { ...old, name: "site" }
  const next = container("web", { id: "id-next" })
  expect(nowOf(state({ containers: [next, renamed] }), old)).toBe(renamed)
  expect(nowOf(state({ containers: [container("db"), next] }), old)).toBe(next)
  expect(nowOf(state({ containers: [container("db")] }), old)).toBeUndefined()
})

test("without projects there is no heading", () => {
  expect(rowsOf(state({ containers: [container("alone")] }), "container", "")).toHaveLength(1)
})

test("only what nothing uses can be removed", () => {
  const lists = state({
    images: [{ id: "sha256:0123456789abcdef", tags: [], size: 1_500_000, usedBy: [] }],
    volumes: [{ name: "data", driver: "local", project: null, usedBy: ["web"] }],
    networks: [{ id: "n", name: "bridge", driver: "bridge", builtIn: true, project: null, usedBy: [] }],
  })
  expect(rowsOf(lists, "image", "")).toMatchObject([{ name: "Without a name, 0123456789ab", detail: "1.5 MB · Not in use", fixed: null }])
  expect(rowsOf(lists, "volume", "")).toMatchObject([{ detail: "Used by web", fixed: "in use" }])
  expect(rowsOf(lists, "network", "")).toMatchObject([{ detail: "Comes with Docker · bridge", fixed: "built in" }])
})

test("a state is said in plain words that stay true", () => {
  const said = (state: string, status: string) => doing(container("x", { state, status }))
  expect(said("running", "Up 1 minute (unhealthy)")).toBe("Unhealthy")
  expect(said("exited", "Exited (137) 1 minute ago")).toBe("Stopped with code 137")
  expect(said("exited", "Exited (0) 1 minute ago")).toBe("Stopped")
  expect([sizeOf(12), sizeOf(999_999), sizeOf(45_600_000)]).toEqual(["12 B", "1.0 MB", "46 MB"])
})

test("a log keeps its newest lines and counts what left", () => {
  const book = new LogBook(3)
  expect(book.add(["a", "b", "c"], 0)).toBe(0)
  expect(book.add(["d"], 0)).toBe(1)
  expect([book.lines, book.first]).toEqual([["b", "c", "d"], 1])
  book.add(["z"], 4000)
  expect(book.lines).toEqual(["d", "[4,000 lines came too fast to show]", "z"])
  expect(book.next()).toMatchObject({ lines: [], first: 6 })
})

test("a log that is read again goes on where it was", () => {
  const reread = (had: string[], ...batches: string[][]) => {
    const book = new LogBook(100)
    book.add(had, 0)
    book.readAgain()
    for (const lines of batches) book.add(lines, 0)
    return book.lines.join("")
  }
  expect(reread(["a", "b", "c"], ["b", "c", "d"])).toBe("abcd")
  expect(reread(["a", "b", "c"], ["a", "b", "c"], ["d"])).toBe("abcd")
  expect(reread(["x"], ["x", "y", "x"])).toBe("xyx")
  // The first batch may end before what is known does.
  expect(reread(["a", "b", "c", "d"], ["b"], ["c", "d", "e"])).toBe("abcde")
  expect(reread(["a", "b"], ["e", "f"])).toBe("ab[Some lines are missing here]ef")
  const book = new LogBook(100)
  book.add(["a"], 0)
  book.add(["c", "d"], 5)
  book.readAgain()
  book.add(["b", "c", "d", "e"], 0)
  expect(book.lines).toEqual(["a", "[5 lines came too fast to show]", "c", "d", "e"])
})
