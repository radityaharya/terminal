import { defaultKeymap } from "@codemirror/commands"
import { syntaxHighlighting } from "@codemirror/language"
import { goToNextChunk, goToPreviousChunk, MergeView, unifiedMergeView } from "@codemirror/merge"
import { Compartment, EditorState, type Extension } from "@codemirror/state"
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view"
import { ChevronDown, ChevronUp } from "lucide-react"
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { fileName, type FileRef } from "@/control/files"
import type { Result } from "@/control/result"
import type { FileRead } from "@/ipc/bindings"
import { useControl } from "../context"
import { editorColours } from "./highlight"
import { languageFor } from "./language"

/** From this width the two stand side by side, and below it they are one text. */
const SIDES = 640

/** How often the disk is looked at again. */
const LOOK_TIME = 2000

export type CompareHandle = { focus(): void }

type Text = Extract<FileRead, { type: "text" }>

const tint = (colour: string, part: number) => `color-mix(in srgb, ${colour} ${part}%, transparent)`
const OLD = "var(--syn-error)"
const NEW = "var(--syn-string)"

const look = EditorView.theme({
  "&": { backgroundColor: "transparent", color: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "var(--line)" },
  ".cm-content": { caretColor: "var(--caret)", padding: "0" },
  ".cm-line, div.cm-deletedLine": { padding: "0 8px", unicodeBidi: "plaintext" },
  ".cm-deletedChunk": { paddingLeft: "0" },
  ".cm-gutters": { backgroundColor: "var(--file-paper)", color: "inherit", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 1ch", minWidth: "4ch", opacity: "0.6" },
  ".cm-cursor": { borderLeftColor: "var(--caret)", borderLeftWidth: "2px" },
  "& > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: "var(--selection)" },
  "&.cm-merge-a .cm-changedLine, .cm-deletedChunk": { backgroundColor: tint(OLD, 12) },
  "&.cm-merge-b .cm-changedLine, &.cm-unified .cm-changedLine, .cm-insertedLine": { backgroundColor: tint(NEW, 12) },
  "&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText": { background: tint(OLD, 18) },
  "&.cm-merge-b .cm-changedText, &.cm-unified .cm-changedText": { background: tint(NEW, 18) },
  // The colours of code are too faint on a tint.
  ".cm-changedLine, .cm-changedLine span, .cm-deletedChunk .cm-deletedLine, .cm-deletedChunk .cm-deletedLine *": { color: "var(--foreground)" },
  "del, .cm-deletedLine": { textDecoration: "none" },
  ".cm-collapsedLines": { background: tint("currentColor", 7), color: "inherit", padding: "4px 8px" },
})

type Props = {
  ref: Ref<CompareHandle>
  pane: string
  file: FileRef
  /** The pane's. */
  width: number
}

export default function Compare({ ref, pane, file, width }: Props) {
  const control = useControl()
  const host = useRef<HTMLDivElement>(null)
  const shownIn = useRef<EditorView>(null)
  /** What is shown of the disk, and what was found there since. */
  const [shown, setShown] = useState<Text>()
  const [newest, setNewest] = useState<Result<FileRead>>()
  const [busy, setBusy] = useState(false)
  const sides = width >= SIDES
  const mine = control.draftOf(file.id)?.text() ?? ""
  const where = file.server ?? "this computer"

  useImperativeHandle(ref, () => ({ focus: () => shownIn.current?.focus() }), [])

  const last = useRef<Result<FileRead>>(undefined)
  const looking = useRef<Promise<void>>(undefined)
  /** One look at a time, as a slow server answers later than the next one is due. */
  const lookAgain = () =>
    (looking.current ??= control.diskFile(file.id, last.current).then((read) => {
      looking.current = undefined
      last.current = read
      setNewest(read)
      if (read.ok && read.value.type === "text") setShown((shown) => shown ?? (read.value as Text))
    }))
  useEffect(() => {
    void lookAgain()
    const timer = setInterval(() => void lookAgain(), LOOK_TIME)
    return () => clearInterval(timer)
  }, [file.id, file.machine])

  useLayoutEffect(() => {
    if (!shown) return
    const language = new Compartment()
    const common: Extension[] = [
      lineNumbers(),
      drawSelection(),
      EditorView.lineWrapping,
      EditorState.readOnly.of(true),
      EditorState.tabSize.of(4),
      EditorView.perLineTextDirection.of(true),
      syntaxHighlighting(editorColours),
      look,
      // Escape is the pane's, and leads back to the text.
      keymap.of([{ key: "F7", run: goToNextChunk, shift: goToPreviousChunk }, ...defaultKeymap.filter(({ key }) => key !== "Escape")]),
      language.of([]),
    ]
    const named = (label: string) => EditorView.contentAttributes.of({ "aria-label": label })
    const collapseUnchanged = { margin: 3, minSize: 8 }
    const diffConfig = { scanLimit: 500, timeout: 500 }
    let views: EditorView[]
    let destroy: () => void
    if (sides) {
      const merge = new MergeView({
        parent: host.current!,
        a: { doc: shown.text, extensions: [common, named(`On ${where}`)] },
        b: { doc: mine, extensions: [common, named("Yours")] },
        collapseUnchanged,
        diffConfig,
      })
      views = [merge.b, merge.a]
      destroy = () => merge.destroy()
    } else {
      const one = new EditorView({
        parent: host.current!,
        doc: mine,
        extensions: [common, named("Yours and the one on disk"), EditorView.editorAttributes.of({ class: "cm-unified" }), unifiedMergeView({ original: shown.text, mergeControls: false, collapseUnchanged, diffConfig })],
      })
      views = [one]
      destroy = () => one.destroy()
    }
    shownIn.current = views[0]
    // What had the keyboard may have gone just now, with the view or the button that had it.
    const at = document.activeElement
    if (control.focusedPane() === pane && (at === document.body || host.current!.closest("[data-file]")?.contains(at))) views[0].focus()
    let wanted = true
    const description = mine.length <= 2 * 1024 * 1024 && languageFor(fileName(file.path), views[0].state.doc.line(1).text)
    if (description)
      void description.load().then(
        (support) => wanted && views.forEach((view) => view.dispatch({ effects: language.reconfigure(support) })),
        () => {},
      )
    return () => {
      wanted = false
      shownIn.current = null
      destroy()
    }
  }, [shown, sides])

  const now = newest?.ok ? newest.value : null
  const moved = shown && now && !(now.type === "text" && now.version === shown.version)
  const notice = file.offline
    ? `${file.server} isn’t connected.`
    : newest && !newest.ok
      ? newest.error.message
      : now?.type === "missing"
        ? `It is no longer on ${where}.`
        : now && now.type !== "text"
          ? `What is on ${where} now can’t be shown as text.`
          : moved
            ? `It changed again on ${where}. What you see below is no longer there.`
            : shown && shown.text.replace(/\r\n?/g, "\n") === mine.replace(/\r\n?/g, "\n")
              ? "The lines read the same. Only the line endings or the encoding differ."
              : null
  const stale = !shown || !now || moved || file.offline || busy

  const choose = async (run: () => Promise<Result>) => {
    setBusy(true)
    const result = await run()
    if (!result.ok) await lookAgain()
    setBusy(false)
  }
  const step = (command: typeof goToNextChunk) => {
    const view = shownIn.current
    if (!view) return
    command(view)
    view.focus()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col font-sans text-ui">
      <div className="flex shrink-0 flex-wrap gap-x-4 border-b px-4 py-1 text-caption">
        <p className="min-w-0 flex-1 basis-40 truncate">
          <span aria-hidden className="mr-2 inline-block size-2 rounded-full" style={{ background: OLD }} />
          On disk, on <bdi>{where}</bdi>
        </p>
        <p className="min-w-0 flex-1 basis-40 truncate">
          <span aria-hidden className="mr-2 inline-block size-2 rounded-full" style={{ background: NEW }} />
          Yours, not saved
        </p>
      </div>
      {notice && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-muted px-4 py-1">
          <p className="min-w-0 wrap-anywhere">{notice}</p>
          {moved && now?.type === "text" && (
            <Button variant="outline" size="row" onClick={() => setShown(now)}>
              Show the newest
            </Button>
          )}
        </div>
      )}
      <div ref={host} data-compare className="min-h-0 flex-1 overflow-auto py-2 [&_.cm-mergeView]:h-full [&>.cm-editor]:h-full" style={{ fontFamily: "var(--file-font)", fontSize: "var(--code)" }}>
        {!shown && !notice && <p className="px-4 text-muted-foreground">Reading what is there…</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 border-t px-2 py-1">
        <div className="mr-auto flex gap-1">
          <Button variant="ghost" size="icon" aria-label="Previous difference" title="Previous difference (Shift F7)" disabled={!shown} onClick={() => step(goToPreviousChunk)}>
            <ChevronUp />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Next difference" title="Next difference (F7)" disabled={!shown} onClick={() => step(goToNextChunk)}>
            <ChevronDown />
          </Button>
        </div>
        <Button variant="ghost" size="row" title="Back to your text (Escape)" onClick={() => control.endCompare(file.id)}>
          Close
        </Button>
        <Button variant="outline" size="row" disabled={!!stale} onClick={() => void choose(() => control.loadFile(file.id, shown!.version))}>
          Load that one
        </Button>
        <Button size="row" disabled={busy || (!!stale && now?.type !== "missing")} onClick={() => void choose(() => control.saveFile(file.id, now?.type === "missing" ? null : shown?.version))}>
          Keep mine
        </Button>
      </div>
    </div>
  )
}
