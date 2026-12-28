import { type ChangeSpec, EditorSelection, EditorState, type Extension, type Text, type TransactionSpec } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import type { Draft } from "@/control/files"
import { endingOf } from "./ending"

/** One step of indenting, as the file does it. */
export function indentOf(text: string): string {
  const head = text.slice(0, 100_000)
  if (/^\t/m.test(head)) return "\t"
  const widths = [...head.matchAll(/^( +)\S/gm)].map((match) => match[1].length).filter((width) => width > 1)
  return " ".repeat(widths.length ? Math.min(8, ...widths) : 2)
}

/** A file's text as it is being edited. It outlives the views that show it, with its undo history. */
export class Document implements Draft {
  state!: EditorState
  view?: EditorView
  /** Where the view was scrolled to. */
  scroll?: ReturnType<EditorView["scrollSnapshot"]>
  /** The cursor is to be brought into view by the next view. */
  reveal = true
  /** Mixed endings stay as they are, as part of the lines. */
  ending!: ReturnType<typeof endingOf>
  private onDisk!: Text

  constructor(
    text: string,
    private readonly extensions: (document: Document) => Extension,
    line = 1,
    column = 1,
  ) {
    this.open(text)
    this.jump(line, column)
  }

  private open(text: string) {
    this.ending = endingOf(text)
    this.state = EditorState.create({ doc: text, extensions: [EditorState.lineSeparator.of(this.ending ?? "\n"), this.extensions(this)] })
    this.onDisk = this.state.doc
  }

  dispatch(spec: TransactionSpec) {
    if (this.view) this.view.dispatch(spec)
    else this.state = this.state.update(spec).state
  }

  text(): string {
    return this.state.sliceDoc()
  }

  changed(): boolean {
    return !this.state.doc.eq(this.onDisk)
  }

  /** `text` is on disk now. Says whether more was typed since. */
  saved(text: string): boolean {
    this.onDisk = this.state.toText(text)
    return this.changed()
  }

  /** Takes what is on disk now. The cursor stays where the text around it did. */
  load(text: string) {
    if (endingOf(text) !== this.ending) {
      const at = this.state.selection.main.head
      this.open(text)
      this.state = this.state.update({ selection: { anchor: Math.min(at, this.state.doc.length) } }).state
      this.view?.setState(this.state)
      return
    }
    const next = this.state.toText(text)
    const [before, after] = [this.state.doc.toString(), next.toString()]
    let start = 0
    while (start < before.length && before[start] === after[start]) start++
    let end = 0
    while (end < Math.min(before.length, after.length) - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
    const change: ChangeSpec = { from: start, to: before.length - end, insert: next.slice(start, after.length - end) }
    this.onDisk = next
    this.dispatch({ changes: change })
  }

  /** Puts the cursor at a place counted from 1, and brings it into view. */
  jump(line: number, column: number) {
    const found = this.state.doc.line(Math.min(Math.max(1, line), this.state.doc.lines))
    const at = found.from + Math.min(Math.max(0, column - 1), found.length)
    this.scroll = undefined
    this.reveal = !this.view
    this.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: "center" }) })
  }
}
