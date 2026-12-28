import { expect, test } from "bun:test"
import { type FileIn, fileSought, whereIs } from "./sought"

const file = (path: string, server: string | null = null): FileIn => ({ id: path, pane: "pane-2", path, server, machine: null, profile: null, way: null, line: 1, column: 1, unsaved: false })
const files = [file("/home/me/forest/notes.md"), file("/etc/behind.conf", "Cedar")]

test("a search for a file's name leads with that file, also one behind the front", () => {
  expect(fileSought("~/forest", files, "notes")?.path).toBe("/home/me/forest/notes.md")
  expect(fileSought("~/forest", files, "behind")?.path).toBe("/etc/behind.conf")
  expect(fileSought("~/forest", files, "cedar behind")?.path).toBe("/etc/behind.conf")
})

test("a search for the tab, a folder or a machine stays with the tab", () => {
  for (const query of ["", "forest", "cedar", "etc", "nothing"]) expect(fileSought("~/forest", files, query)).toBeUndefined()
  expect(fileSought("notes.md", files, "notes")).toBeUndefined()
})

test("the row says where the file is", () => {
  expect(whereIs(files[0], "/home/me")).toBe("~/forest")
  expect(whereIs(files[1], "/home/me")).toBe("Cedar, /etc")
})
