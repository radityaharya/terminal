import { Files, Save, Search } from "lucide-react"
import { type CSSProperties, type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Control } from "@/control/control"
import { fileName, folderOf, frontFile, type FileRef } from "@/control/files"
import type { Result } from "@/control/result"
import { isDark, paletteOf, settingsInUse, type Tab, themeOf } from "@/control/store"
import type { FileRead } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { currentMatch, matchColor, mix } from "@/theme/theme"
import { useApp, useControl, useKeys } from "../context"
import { placeIn } from "../filter"
import { FindBar } from "../FindBar"
import { loadable } from "../loadable"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { fontOf } from "../settings/Sample"
import { keepFocus } from "../tabs"
import { sizeText } from "./text"
import type { Cursor, EditorHandle } from "./Editor"
import { endingOf } from "./ending"

/** What the menu of any pane can do with its place. */
export const placeItems = (control: Control, id: string, tab: Tab | undefined) =>
  [
    { label: "Split right", action: "splitRight", run: () => control.splitPane(id, "row") },
    { label: "Split down", action: "splitDown", run: () => control.splitPane(id, "column") },
    ...(tab?.root.type === "split"
      ? [{ label: tab.maximized ? "Show all panes" : "Maximise", action: "maximizePane", run: () => control.toggleMaximized(id) } as const]
      : []),
    "divider",
    { label: "Close", action: "closePane", run: () => void control.closePane(id) },
  ] as const

/** The file as it was read, read again each time it comes into view or is opened again. */
function useRead(file: FileRef | undefined) {
  const control = useControl()
  const [loaded, setLoaded] = useState<{ id: string; read: Result<FileRead> }>()
  const [asked, setAsked] = useState({ times: 0, head: "" })
  useEffect(() => {
    if (!file) return
    let wanted = true
    void control.readFile(file.id, asked.head === file.id).then((read) => wanted && setLoaded({ id: file.id, read }))
    return () => {
      wanted = false
    }
  }, [control, file?.id, file?.machine, asked])
  return {
    read: file && (loaded?.id === file.id ? loaded.read : control.textOf(file.id)),
    again: () => setAsked((asked) => ({ ...asked, times: asked.times + 1 })),
    showStart: () => file && setAsked(({ times }) => ({ times: times + 1, head: file.id })),
  }
}

/** The editor stays out of the launch. */
const Editor = loadable("The editor", () => import("./Editor"))

/** Why there is no text to show. */
function whyNot(read: Result<FileRead>): string | null {
  if (!read.ok) return read.error.message
  const file = read.value
  switch (file.type) {
    case "text":
      return null
    case "binary":
      return `This isn’t text, so it can’t be shown here. ${sizeText(file.size)}.`
    case "large":
      return `This file is ${sizeText(file.size)}. Files over 10 MB open read-only, and only their first 1 MB.`
    case "missing":
      return "This file isn’t there any more."
    case "special":
      return "This isn’t a file, so it can’t be shown here."
    case "refused":
      return `Couldn’t read this file. ${file.reason}`
  }
}

export function FilePane({ id, style, dimmed }: { id: string; style: CSSProperties; dimmed: boolean }) {
  const control = useControl()
  const pane = useApp((state) => state.panes[id])
  const tab = useApp((state) => state.tabs.find((other) => other.activePane === id))
  const finding = useApp((state) => state.finding === id)
  const home = useApp((state) => state.home)
  const family = useApp((state) => settingsInUse(state).fontFamily)
  const weight = useApp((state) => settingsInUse(state).fontWeight)
  const ligatures = useApp((state) => settingsInUse(state).ligatures)
  const size = useApp((state) => Math.min(48, Math.max(6, settingsInUse(state).fontSize + state.zoom)))
  const palette = useApp(paletteOf)
  const theme = useApp(themeOf)
  const dark = useApp(isDark)
  const findKeys = useKeys("find")
  const body = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorHandle>(null)
  /** The editor was wanted before it was there. */
  const wanted = useRef(false)
  const [replacing, setReplacing] = useState(false)
  const [going, setGoing] = useState(false)
  const [cursor, setCursor] = useState<Cursor>({ line: 1, column: 1 })
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const [others, setOthers] = useState<MenuPoint | null>(null)
  const file = frontFile(pane?.files ?? null)
  const { read, again, showStart } = useRead(file)

  const readAgain = useRef(again)
  readAgain.current = again
  const giveKeyboard = () => {
    wanted.current = !editor.current
    if (editor.current) editor.current.focus()
    else body.current?.focus({ preventScroll: true })
  }
  useEffect(
    () =>
      control.attachView(id, {
        focus: giveKeyboard,
        reload: () => readAgain.current(),
        selection: () => {
          if (editor.current) return editor.current.selection()
          const selection = getSelection()
          return selection && body.current?.contains(selection.anchorNode) ? selection.toString() : ""
        },
        find: (query, direction) => editor.current?.find(query, direction) ?? { index: -1, count: 0 },
        findCount: () => editor.current?.findCount() ?? { index: -1, count: 0 },
        endFind: () => editor.current?.endFind(),
        replace: (query, insert, all) => editor.current?.replace(query, insert, all) ?? { index: -1, count: 0 },
      }),
    [control, id],
  )
  // Another file takes the keyboard over from the editor that goes with the one before.
  useLayoutEffect(() => {
    const at = document.activeElement
    if (control.focusedPane() === id && (at === document.body || body.current?.contains(at))) giveKeyboard()
  }, [file?.id])
  // Another program may have changed it while the window was away.
  useEffect(() => {
    const look = () => readAgain.current()
    window.addEventListener("focus", look)
    return () => window.removeEventListener("focus", look)
  }, [])
  useEffect(() => {
    if (!finding) setReplacing(false)
  }, [finding])

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    control.focusPane(id)
    setMenu({ x: event.clientX, y: event.clientY })
  }

  const shown = read?.ok && read.value.type === "text" ? read.value : null
  const editable = shown !== null && shown.locked === null
  const save = () => file && void control.saveFile(file.id).then((result) => control.report(result))
  const reconnect = () => file && control.report(control.reconnectFile(file.id))
  const paste = () =>
    void control.clipboardText().then((result) => {
      control.report(result)
      if (result.ok) editor.current?.insert(result.value)
    })

  const onKeyDown = (event: KeyboardEvent) => {
    const { key, ctrlKey, shiftKey, altKey, metaKey } = event
    // What the editor used already stays its own.
    if (event.defaultPrevented || altKey || metaKey) return
    const letter = ctrlKey && !shiftKey ? key.toLowerCase() : ""
    if (key === "Escape" && !ctrlKey && !shiftKey) {
      if (going) {
        setGoing(false)
        editor.current?.focus()
      } else if (finding) control.closeFind()
      else control.backToTerminal(id)
    } else if (letter === "s") save()
    else if (letter === "w" && file) void control.closeFile(id, file.id).then((result) => control.report(result))
    else if (letter === "f") control.openFind(id)
    else if (letter === "h" && editable) {
      setReplacing(true)
      control.openFind(id)
    } else if (letter === "g" && shown) setGoing(true)
    else if (key === "F3" && !ctrlKey) {
      if (finding) control.find(id, control.store.getState().findText, shiftKey ? "previous" : "next")
      else control.openFind(id)
    } else return
    event.preventDefault()
  }

  const ending = shown ? endingOf(shown.text) : "\n"
  const notes = shown
    ? [
        file?.offline && `${file.server} isn’t connected${file.unsaved ? ", your changes are kept here" : ""}`,
        !editable ? "Read-only" : file?.saving ? "Saving…" : file?.stale === "gone" ? "Deleted on disk" : file?.stale ? "Changed on disk" : file?.unsaved ? "Not saved" : file?.server != null ? `Saved on ${file.server}` : "Saved",
        shown.locked,
        shown.encoding === "windows1252" && "Windows-1252",
        shown.encoding.startsWith("utf16") && "UTF-16",
        ending === "\r\n" && "CRLF",
        ending === null && "Mixed line endings",
      ].filter(Boolean)
    : []
  const [currentFill, currentText] = currentMatch(palette, dark)
  const { background, foreground, colors } = palette.terminal
  // The program colours of the terminal's theme: it was made to read well on this background.
  const [, red, green, yellow, blue, magenta, cyan] = colors
  const syntax = { "--syn-keyword": magenta, "--syn-string": green, "--syn-number": yellow, "--syn-function": blue, "--syn-type": cyan, "--syn-error": red, "--syn-comment": mix(background, foreground, 0.68) }
  const colours = { background, color: foreground, "--file-paper": background, "--match": matchColor(theme, dark), "--current-match": currentFill, "--current-text": currentText, "--caret": palette.terminal.cursor, "--selection": palette.terminal.selection, ...syntax } as CSSProperties
  const folder = file ? (folderOf(file.path) ?? "") : ""
  const open = pane?.files?.open ?? []

  return (
    <section aria-label="File" style={style} className="@container absolute flex flex-col">
      {file && (
        <header onMouseDown={keepFocus} className="flex h-10 shrink-0 items-center gap-2 border-b pr-2 pl-4 @max-[12rem]:gap-1 @max-[12rem]:pl-2">
          {file.unsaved && <span role="img" aria-label="Not saved" title="Not saved" className="size-2 shrink-0 rounded-full bg-peach" />}
          <p className="flex min-w-0 flex-1 items-baseline gap-2" title={`${file.path} on ${file.server ?? "this computer"}`}>
            <bdi className="max-w-full shrink-0 truncate text-label">{fileName(file.path)}</bdi>
            <span className="min-w-0 truncate text-caption text-muted-foreground @max-[12rem]:hidden">
              <bdi>{file.server ?? "This computer"}</bdi> · <bdi>{file.server === null ? placeIn({ server: null, cwd: folder }, home) : folder}</bdi>
            </span>
          </p>
          {open.length > 1 && (
            <Button
              variant="ghost"
              size="row"
              className="px-2"
              title="Other files in this pane"
              onClick={({ currentTarget }) => {
                const { left, bottom } = currentTarget.getBoundingClientRect()
                setOthers({ x: left, y: bottom })
              }}
            >
              <Files />
              {open.length}
            </Button>
          )}
          {shown && (
            <Button variant="ghost" size="icon" aria-label="Find" title={findKeys ? `Find (${findKeys})` : "Find"} onClick={() => control.openFind(id)}>
              <Search />
            </Button>
          )}
        </header>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
        <div
          ref={body}
          data-file={id}
          tabIndex={-1}
          onFocus={(event) => {
            control.notePaneFocus(id)
            if (!event.currentTarget.contains(event.relatedTarget)) again()
          }}
          onContextMenu={onContextMenu}
          style={colours}
          className={cn("flex min-h-0 flex-1 flex-col outline-none transition-opacity", dimmed && "opacity-70")}
        >
          {shown && file ? (
            <div className="flex min-h-0 flex-1 flex-col py-2" style={{ fontFamily: fontOf(family), fontSize: size, fontWeight: weight, fontVariantLigatures: ligatures ? "normal" : "none", "--line": `${Math.round(size * 1.5)}px` } as CSSProperties}>
              <Editor.View
                key={file.id}
                ref={(handle) => {
                  editor.current = handle
                  // It loads after the pane was given the keyboard.
                  if (handle && wanted.current && document.activeElement === body.current) handle.focus()
                  if (handle) wanted.current = false
                }}
                file={file}
                read={shown}
                onCursor={setCursor}
                font={`${family} ${weight} ${size}`}
              />
            </div>
          ) : (
            (read || !file) && (
              <div className="m-auto flex max-h-full max-w-full flex-col items-center gap-2 overflow-y-auto p-4 text-center font-sans text-ui @max-[12rem]:p-2">
                <p className="max-w-full wrap-anywhere select-text">{read ? whyNot(read) : "The files this pane had open couldn’t be read from the last session."}</p>
                {file?.offline && <Button onClick={reconnect}>Reconnect</Button>}
                {read?.ok && read.value.type === "large" && <Button onClick={showStart}>Show it</Button>}
              </div>
            )
          )}
        </div>
        {finding && <FindBar pane={id} file replace={replacing && editable} />}
        {going && (
          <input
            autoFocus
            aria-label="Go to line"
            placeholder="Go to line"
            inputMode="numeric"
            onBlur={() => setGoing(false)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return
              event.preventDefault()
              setGoing(false)
              editor.current?.goTo(Number.parseInt(event.currentTarget.value, 10) || 1)
            }}
            className="absolute top-2 right-4 z-20 h-10 w-40 max-w-[calc(100%-32px)] animate-enter rounded-lg bg-card px-3 text-ui shadow-float outline-none select-text"
          />
        )}
      </div>
      {notes.length > 0 && (
        <footer onMouseDown={keepFocus} className="flex min-h-8 shrink-0 items-center gap-2 border-t pr-2 pl-4 text-caption text-muted-foreground @max-[12rem]:pl-2">
          <p role="status" title={[...notes, file && file.server !== null && editable && "Saving keeps permissions, but not access lists (ACLs)"].filter(Boolean).join(". ")} className="min-w-0 flex-1 truncate">
            {notes.join(" · ")}
          </p>
          <button type="button" title="Go to line (Ctrl+G)" className="h-6 shrink-0 rounded-sm px-1 tabular-nums hover:text-foreground @max-xs:hidden" onClick={() => setGoing(true)}>
            Line {cursor.line}, column {cursor.column}
          </button>
          {file?.offline && (
            <Button variant="ghost" size="row" onClick={reconnect}>
              Reconnect
            </Button>
          )}
          {editable && !file?.offline && (file?.unsaved || file?.stale) && (
            <Button variant="ghost" size="row" title="Save (Ctrl+S)" disabled={file.saving} onClick={save}>
              <Save />
              Save
            </Button>
          )}
        </footer>
      )}
      <PointMenu
        point={others}
        onClose={() => {
          setOthers(null)
          control.focusPane(id)
        }}
        items={open.map((other) => ({ label: fileName(other.path), run: () => void control.showFile(id, other.id) }))}
      />
      <PointMenu
        point={menu}
        onClose={() => {
          setMenu(null)
          control.focusPane(id)
        }}
        items={[
          ...(editable
            ? [
                {
                  label: "Cut",
                  disabled: !menu || !control.hasSelection(id),
                  run: () =>
                    void control.copySelection(id).then((result) => {
                      control.report(result)
                      if (result.ok) editor.current?.insert("")
                    }),
                },
              ]
            : []),
          {
            label: "Copy",
            action: "copy",
            disabled: !menu || !control.hasSelection(id),
            run: () => void control.copySelection(id).then((result) => control.report(result)),
          },
          ...(editable ? [{ label: "Paste", run: paste }] : []),
          { label: "Select all", disabled: !shown, run: () => editor.current?.selectAll() },
          { label: "Find", action: "find", disabled: !shown, run: () => control.openFind(id) },
          { label: "Go to line", disabled: !shown, run: () => setGoing(true) },
          ...(file && open.length > 1 ? [{ label: "Close this file", run: () => void control.closeFile(id, file.id) }] : []),
          ...(editable ? [{ label: "Save", disabled: !file?.unsaved, run: save }] : []),
          "divider",
          ...placeItems(control, id, tab),
        ]}
      />
    </section>
  )
}
