import { invertedEffects, isolateHistory } from "@codemirror/commands"
import { type ChangeSpec, Compartment, EditorSelection, EditorState, type Extension, Text, type TransactionSpec } from "@codemirror/state"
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

const separator = new Compartment()
const separated = (ending: string) => EditorState.lineSeparator.of(ending)
/** Undoing a load from disk brings back the line ending as well as the lines. */
const endingUndone = invertedEffects.of(({ startState, state }) => (startState.lineBreak === state.lineBreak ? [] : [separator.reconfigure(separated(startState.lineBreak))]))

/** Mixed endings stay as they are, as part of the lines. */
const breakOf = (text: string) => endingOf(text) ?? "\n"

/** A file's text as it is being edited. It outlives the views that show it, with its undo history. */
export class Document implements Draft {
  state!: EditorState
  view?: EditorView
  /** Where the view was scrolled to. */
  scroll?: ReturnType<EditorView["scrollSnapshot"]>
  /** The cursor is to be brought into view by the next view. */
  reveal = true
  private onDisk: Text
  private diskBreak: string

  constructor(
    text: string,
    extensions: (document: Document) => Extension,
    line = 1,
    column = 1,
  ) {
    this.diskBreak = breakOf(text)
    this.state = EditorState.create({ doc: text, extensions: [separator.of(separated(this.diskBreak)), endingUndone, extensions(this)] })
    this.onDisk = this.state.doc
    this.jump(line, column)
  }

  dispatch(spec: TransactionSpec) {
    if (this.view) this.view.dispatch(spec)
    else this.state = this.state.update(spec).state
  }

  text(): string {
    return this.state.sliceDoc()
  }

  changed(): boolean {
    return this.state.lineBreak !== this.diskBreak || !this.state.doc.eq(this.onDisk)
  }

  /** `text` is on disk now. Says whether more was typed since. */
  saved(text: string): boolean {
    // What was written was joined by the document's own break, which one line doesn't show.
    const own = this.state.lineBreak
    this.diskBreak = text.includes(own) || !/[\r\n]/.test(text) ? own : breakOf(text)
    this.onDisk = Text.of(text.split(this.diskBreak))
    return this.changed()
  }

  /** Takes what is on disk now. The cursor stays where the text around it did. */
  load(text: string) {
    this.diskBreak = breakOf(text)
    const next = Text.of(text.split(this.diskBreak))
    const [before, after] = [this.state.doc.toString(), next.toString()]
    let start = 0
    while (start < before.length && before[start] === after[start]) start++
    let end = 0
    while (end < Math.min(before.length, after.length) - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
    const change: ChangeSpec = { from: start, to: before.length - end, insert: next.slice(start, after.length - end) }
    this.onDisk = next
    this.dispatch({ changes: change, annotations: isolateHistory.of("full"), effects: this.state.lineBreak === this.diskBreak ? [] : separator.reconfigure(separated(this.diskBreak)) })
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
