import { defaultKeymap, history, historyKeymap, indentWithTab, simplifySelection } from "@codemirror/commands"
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language"
import { SearchCursor, selectNextOccurrence } from "@codemirror/search"
import { Compartment, EditorSelection, EditorState, type Extension, RangeSetBuilder, StateEffect, StateField, type Text } from "@codemirror/state"
import { Decoration, type DecorationSet, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view"
import { tags as t } from "@lezer/highlight"
import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react"
import { fileName, type FileRef } from "@/control/files"
import type { FindResult } from "@/engine/types"
import type { FileRead } from "@/ipc/bindings"
import { useControl } from "../context"
import { Document, indentOf } from "./document"
import { languageFor } from "./language"
import { MOST_MATCHES } from "./text"

/** Longer files have no colours, which would slow them down. */
const MOST_COLOURED = 2 * 1024 * 1024

export type EditorHandle = {
  focus(): void
  find(query: string, direction: "next" | "previous"): FindResult
  findCount(): FindResult
  endFind(): void
  replace(query: string, insert: string, all: boolean): FindResult
  selection(): string
  selectAll(): void
  /** Replaces what is selected, as typing would. */
  insert(text: string): void
  goTo(line: number): void
}

export type Cursor = { line: number; column: number }

type Found = { query: string; matches: { from: number; to: number }[]; index: number }
const NONE: Found = { query: "", matches: [], index: -1 }

const search = (doc: Text, query: string): Found["matches"] => {
  const matches: Found["matches"] = []
  if (!query) return matches
  const cursor = new SearchCursor(doc, query, 0, doc.length, (text) => text.toLowerCase())
  while (matches.length < MOST_MATCHES && !cursor.next().done) matches.push({ from: cursor.value.from, to: cursor.value.to })
  return matches
}

const setFound = StateEffect.define<Found>()
const foundField = StateField.define<Found>({
  create: () => NONE,
  update(found, change) {
    for (const effect of change.effects) if (effect.is(setFound)) return effect.value
    if (!change.docChanged || !found.query) return found
    const matches = search(change.newDoc, found.query)
    const at = change.newSelection.main.from
    const index = matches.findIndex((match) => match.from >= at)
    return { query: found.query, matches, index: matches.length === 0 ? -1 : Math.max(0, index) }
  },
  provide: (field) =>
    EditorView.decorations.from(field, ({ matches, index }): DecorationSet => {
      const marks = new RangeSetBuilder<Decoration>()
      for (const [at, { from, to }] of matches.entries()) marks.add(from, to, Decoration.mark({ class: at === index ? "cm-found cm-current" : "cm-found" }))
      return marks.finish()
    }),
})

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.self, t.atom, t.bool], color: "var(--syn-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.inserted], color: "var(--syn-string)" },
  { tag: [t.number, t.unit, t.constant(t.name), t.changed], color: "var(--syn-number)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName, t.tagName, t.heading], color: "var(--syn-function)" },
  { tag: t.definition(t.propertyName), color: "var(--syn-function)" },
  { tag: [t.typeName, t.className, t.namespace, t.attributeName, t.url, t.link], color: "var(--syn-type)" },
  { tag: [t.comment, t.meta], color: "var(--syn-comment)" },
  { tag: [t.invalid, t.deleted], color: "var(--syn-error)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: [t.strong, t.heading], fontWeight: "bold" },
])

/** The colours come from the terminal's theme, through variables of the pane. */
const look = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "var(--line)" },
  ".cm-content": { caretColor: "var(--caret)", padding: "0" },
  // Each line takes the direction of its own first strong letter.
  ".cm-line": { padding: "0 16px 0 0", unicodeBidi: "plaintext" },
  ".cm-gutters": { backgroundColor: "var(--file-paper)", color: "inherit", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 2ch", minWidth: "6ch", opacity: "0.5" },
  ".cm-lineNumbers .cm-activeLineGutter": { backgroundColor: "transparent", opacity: "1" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, currentColor 8%, transparent)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--caret)", borderLeftWidth: "2px" },
  "& > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: "var(--selection)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "color-mix(in srgb, currentColor 20%, transparent)" },
  ".cm-found": { backgroundColor: "var(--match)" },
  ".cm-current, .cm-current *": { backgroundColor: "var(--current-match)", color: "var(--current-text)" },
})

const language = new Compartment()
const lock = new Compartment()
const listen = new Compartment()

function extensions(text: string, name: string): Extension {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    history(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    bracketMatching(),
    syntaxHighlighting(colours),
    foundField,
    look,
    indentUnit.of(indentOf(text)),
    EditorState.tabSize.of(4),
    EditorState.allowMultipleSelections.of(true),
    EditorView.clickAddsSelectionRange.of((event) => event.altKey),
    EditorView.perLineTextDirection.of(true),
    EditorView.contentAttributes.of({ "aria-label": name, spellcheck: "false" }),
    keymap.of([
      { key: "Mod-d", run: selectNextOccurrence, preventDefault: true },
      { key: "Mod-Shift-ArrowUp", run: addCursor(false) },
      { key: "Mod-Shift-ArrowDown", run: addCursor(true) },
      indentWithTab,
      ...historyKeymap,
      // Escape ends several cursors. Otherwise it is the pane's, and leads back to the terminal.
      { key: "Escape", run: (view) => view.state.selection.ranges.length > 1 && simplifySelection(view) },
      ...defaultKeymap.filter(({ key }) => key !== "Escape"),
    ]),
    language.of([]),
    lock.of([]),
    listen.of([]),
  ]
}

function addCursor(down: boolean) {
  return (view: EditorView) => {
    const { selection } = view.state
    const added = selection.ranges.map((range) => view.moveVertically(range, down))
    view.dispatch({ selection: EditorSelection.create([...selection.ranges, ...added], selection.mainIndex), scrollIntoView: true })
    return true
  }
}

type Props = {
  ref: Ref<EditorHandle>
  file: FileRef
  read: Extract<FileRead, { type: "text" }>
  onCursor(cursor: Cursor): void
  /** Changes with the font, which the editor has to measure again. */
  font: string
}

export default function Editor({ ref, file, read, onCursor, font }: Props) {
  const control = useControl()
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const report = useRef(onCursor)
  report.current = onCursor

  useLayoutEffect(() => {
    let document = control.draftOf(file.id) as Document | undefined
    if (!document) {
      document = new Document(read.text, () => extensions(read.text, fileName(file.path)), file.line, file.column)
      control.keepDraft(file.id, document, read)
    }
    const held = document
    const cursor = (state: EditorState) => {
      const line = state.doc.lineAt(state.selection.main.head)
      report.current({ line: line.number, column: state.selection.main.head - line.from + 1 })
    }
    const made = new EditorView({ state: held.state, parent: host.current!, scrollTo: held.scroll })
    view.current = made
    held.view = made
    made.dispatch({
      effects: [
        lock.reconfigure(EditorState.readOnly.of(read.locked !== null)),
        listen.reconfigure(
          EditorView.updateListener.of((update) => {
            held.state = update.state
            if (update.docChanged) control.edited(file.id)
            if (update.docChanged || update.selectionSet) cursor(update.state)
          }),
        ),
        ...(held.reveal ? [EditorView.scrollIntoView(made.state.selection.main.head, { y: "center" })] : []),
      ],
    })
    held.reveal = false
    cursor(made.state)
    let wanted = true
    const description = read.text.length <= MOST_COLOURED && languageFor(fileName(file.path), held.state.doc.line(1).text)
    if (description)
      void description.load().then(
        (support) => wanted && made.dispatch({ effects: language.reconfigure(support) }),
        () => {},
      )
    return () => {
      wanted = false
      held.scroll = made.scrollSnapshot()
      held.state = made.state
      held.view = undefined
      view.current = null
      made.destroy()
    }
  }, [control, file.id])

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: lock.reconfigure(EditorState.readOnly.of(read.locked !== null)) })
  }, [read.locked])

  // It only measures by itself when its own size changes, which a zoom doesn't do.
  useLayoutEffect(() => {
    view.current?.requestMeasure()
    let wanted = true
    void window.document.fonts.ready.then(() => wanted && view.current?.requestMeasure())
    return () => {
      wanted = false
    }
  }, [font])

  useImperativeHandle(ref, () => {
    const count = (): FindResult => {
      const found = view.current?.state.field(foundField) ?? NONE
      return { index: found.index, count: found.matches.length }
    }
    const show = (found: Found) => {
      const match = found.matches[found.index]
      view.current?.dispatch({
        effects: [setFound.of(found), ...(match ? [EditorView.scrollIntoView(match.from, { y: "nearest", yMargin: 48 })] : [])],
        selection: match ? { anchor: match.from, head: match.to } : undefined,
      })
    }
    const find = (query: string, direction: "next" | "previous"): FindResult => {
      const editor = view.current
      if (!editor) return { index: -1, count: 0 }
      const last = editor.state.field(foundField)
      if (query === last.query && last.matches.length > 0) {
        show({ ...last, index: (last.index + (direction === "next" ? 1 : -1) + last.matches.length) % last.matches.length })
      } else {
        const matches = search(editor.state.doc, query)
        // The first one from the cursor on, so that looking doesn't jump to the top.
        const at = editor.state.selection.main.from
        const after = matches.findIndex((match) => match.from >= at)
        show({ query, matches, index: matches.length === 0 ? -1 : Math.max(0, after) })
      }
      return count()
    }
    return {
      focus: () => view.current?.focus(),
      find,
      findCount: count,
      endFind: () => view.current?.dispatch({ effects: setFound.of(NONE) }),
      replace(query, insert, all) {
        const editor = view.current
        if (!editor || editor.state.readOnly) return count()
        if (editor.state.field(foundField).query !== query) find(query, "next")
        const found = editor.state.field(foundField)
        const targets = all ? search(editor.state.doc, query) : found.matches[found.index] ? [found.matches[found.index]] : []
        if (targets.length === 0) return count()
        const inserted = editor.state.toText(insert)
        const changes = editor.state.changes(targets.map(({ from, to }) => ({ from, to, insert: inserted })))
        // Past what was put in, so that a replacement holding the query isn't replaced again.
        editor.dispatch({ changes, selection: { anchor: changes.mapPos(targets[0].to, 1) }, userEvent: "input.replace" })
        const next = editor.state.field(foundField)
        show(next)
        return count()
      },
      selection() {
        const state = view.current?.state
        return state ? state.selection.ranges.filter((range) => !range.empty).map((range) => state.sliceDoc(range.from, range.to)).join(state.lineBreak) : ""
      },
      selectAll: () => view.current?.dispatch({ selection: { anchor: 0, head: view.current.state.doc.length } }),
      insert(text) {
        const editor = view.current
        if (!editor || editor.state.readOnly) return
        editor.dispatch(editor.state.replaceSelection(editor.state.toText(text.split(/\r\n|\r|\n/).join(editor.state.lineBreak))), { userEvent: "input.paste", scrollIntoView: true })
      },
      goTo(line) {
        ;(control.draftOf(file.id) as Document | undefined)?.jump(line, 1)
        view.current?.focus()
      },
    }
  }, [control, file.id])

  return <div ref={host} className="min-h-0 flex-1" />
}
