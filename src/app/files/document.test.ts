import { expect, test } from "bun:test"
import { history, undo } from "@codemirror/commands"
import { EditorState } from "@codemirror/state"
import { Document, indentOf } from "./document"
import { endingOf } from "./ending"

const open = (text: string) => new Document(text, () => history())
const type = (document: Document, from: number, insert: string) => document.dispatch({ changes: { from, insert } })

test("every kind of line ending and a last line without one come back as they were", () => {
  for (const text of ["", "a", "a\n", "a\nb", "a\r\nb\r\n", "a\rb\r", "a\r\nb\nc\rd", "\n\n", "ש\r\nمرحبا"]) {
    const document = open(text)
    expect(document.text()).toBe(text)
    expect(document.changed()).toBe(false)
  }
  expect([endingOf("a\r\nb"), endingOf("a\r\nb\n"), endingOf("a")]).toEqual(["\r\n", null, "\n"])
})

test("a new line takes the file's ending", () => {
  const document = open("a\r\nb")
  document.dispatch({ changes: { from: 1, insert: document.state.toText("\r\nx") } })
  expect(document.text()).toBe("a\r\nx\r\nb")
})

test("undoing back to what is on disk leaves nothing unsaved", () => {
  const document = open("one")
  type(document, 3, " two")
  expect(document.changed()).toBe(true)
  undo({ state: document.state, dispatch: (change) => (document.state = change.state) })
  expect(document.changed()).toBe(false)
})

test("what was typed while it was saved stays unsaved", () => {
  const document = open("a")
  type(document, 1, "b")
  const written = document.text()
  type(document, 2, "c")
  expect(document.saved(written)).toBe(true)
  expect(document.saved("abc")).toBe(false)
})

test("loading what is on disk now keeps the cursor with its text", () => {
  const document = new Document("one\ntwo\nthree", () => [], 3, 2)
  document.load("zero\none\ntwo\nthree")
  expect([document.text(), document.changed(), document.state.doc.lineAt(document.state.selection.main.head).text]).toEqual(["zero\none\ntwo\nthree", false, "three"])
  document.load("zero\r\none")
  expect([document.text(), document.changed()]).toEqual(["zero\r\none", false])
})

test("a step of indenting is the file's own", () => {
  expect([indentOf("a\n\tb"), indentOf("a:\n    b\n        c"), indentOf(" * a\n  b"), indentOf("a")]).toEqual(["\t", "    ", "  ", "  "])
})

test("a load with other line endings keeps the listener, and can be undone", () => {
  const document = open("a\nb")
  type(document, 1, " mine")
  const extensions = document.state.facet(EditorState.allowMultipleSelections)
  document.load("a mine\r\nb")
  expect([document.text(), document.changed()]).toEqual(["a mine\r\nb", false])
  expect(document.state.facet(EditorState.allowMultipleSelections)).toBe(extensions)
  // Only the ending differed, and undoing it is a change that can be saved.
  undo({ state: document.state, dispatch: (change) => (document.state = change.state) })
  expect([document.text(), document.changed()]).toEqual(["a mine\nb", true])
  document.load("x\ry")
  expect(document.text()).toBe("x\ry")
  document.load("p\r\nq\nr")
  expect([document.text(), document.changed()]).toEqual(["p\r\nq\nr", false])
  undo({ state: document.state, dispatch: (change) => (document.state = change.state) })
  expect(document.text()).toBe("x\ry")
})

test("a file that is saved is not unsaved, whatever became of its line endings", () => {
  const one = open("a\r\nb")
  one.dispatch({ changes: { from: 1, to: 3, insert: "" } })
  expect(one.saved(one.text())).toBe(false)
  const mixed = open("a\r\nb\r\nc\nd")
  // Without the odd ending out, every line ends alike.
  mixed.dispatch({ changes: { from: mixed.state.doc.line(2).to, to: mixed.state.doc.length, insert: "" } })
  expect(mixed.text()).toBe("a\r\nb\r")
  expect(mixed.saved(mixed.text())).toBe(false)
})
