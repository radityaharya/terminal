import { Columns2, Ellipsis, Eye, Minus, Pencil, Plus, Save, Search } from "lucide-react"
import { type CSSProperties, type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Control } from "@/control/control"
import { fileName, folderOf, frontFile, type FileRef } from "@/control/files"
import type { Result } from "@/control/result"
import { isDark, paletteOf, settingsInUse, type Tab, themeOf } from "@/control/store"
import type { FileRead } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { currentMatch, matchColor, mix } from "@/theme/theme"
import type { Text } from "@codemirror/state"
import { useApp, useControl, useKeys } from "../context"
import { paneIds } from "@/control/layout"
import { placeIn } from "../filter"
import { FindBar } from "../FindBar"
import { loadable } from "../loadable"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { fontOf } from "../settings/Sample"
import { keepFocus } from "../tabs"
import { sizeText } from "./text"
import { Picture } from "./Picture"
import { FileTabs, nameAmong } from "./FileTabs"
import { previewKind } from "./links"
import type { Cursor, EditorHandle } from "./Editor"
import type { PdfHandle, PdfPlace } from "./Pdf"
import type { CompareHandle } from "./Compare"
import { endingOf } from "./ending"

/** What the menu of any pane can do with its place. */
export const placeItems = (control: Control, id: string, tab: Tab | undefined) =>
  [
    { label: "Split right", action: "splitRight", run: () => control.splitPane(id, "row") },
    { label: "Split down", action: "splitDown", run: () => control.splitPane(id, "column") },
    ...(tab?.root.type === "split"
      ? [
          { label: tab.maximized ? "Show all panes" : "Maximise", action: "maximizePane", run: () => control.toggleMaximized(id) } as const,
          { label: "Move to a new tab", action: "movePaneToTab", run: () => control.movePaneToTab(id) } as const,
        ]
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
const Preview = loadable("The preview", () => import("./Preview"))
const Pdf = loadable("The PDF viewer", () => import("./Pdf"))
const Compare = loadable("Compare", () => import("./Compare"))

/** From this width the header names its views, and from the next there is room for two. */
const NAMED = 560
const WIDE = 900

/** Why there is no text to show. */
function whyNot(read: Result<FileRead>): string | null {
  if (!read.ok) return read.error.message
  const file = read.value
  switch (file.type) {
    case "text":
    case "picture":
    case "pdf":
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
  const [fileMenu, setFileMenu] = useState<(MenuPoint & { file: string }) | null>(null)
  const alone = useApp((state) => state.tabs.find(({ root }) => paneIds(root).includes(id))?.root.type === "pane")
  const file = frontFile(pane?.files ?? null)
  const { read, again, showStart } = useRead(file)
  const section = useRef<HTMLElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    watch.observe(section.current!)
    return () => watch.disconnect()
  }, [])
  const [text, setText] = useState<{ id: string; doc: Text }>()
  const [picture, setPicture] = useState("")

  const shown = read?.ok && read.value.type === "text" ? read.value : null
  const image = read?.ok && read.value.type === "picture" ? read.value : null
  const kind = file && shown ? previewKind(file.path) : null
  const paged = read?.ok && read.value.type === "pdf" ? read.value : null
  const pdf = useRef<PdfHandle | null>(null)
  const [place, setPlace] = useState<PdfPlace & { id: string }>()
  const compared = !!(file?.comparing && shown)
  const comparing = useRef(compared)
  comparing.current = compared
  const at = paged && place?.id === file?.id ? place : undefined
  // A new, empty file is for writing, and a line was asked for in the text.
  const single = !kind ? "edit" : (file?.view ?? ((file?.line ?? 1) > 1 || !shown?.text ? "edit" : "preview"))
  const mode = kind && file?.both && width >= WIDE ? "both" : single
  const modeNow = useRef(mode)
  modeNow.current = mode
  // What was first shown stays, so that saving a new file doesn't turn it into its preview.
  useEffect(() => {
    if (file && kind && !file.view) control.setFileView(file.id, { view: single })
  }, [file?.id, kind, file?.view])
  const show = (view: "edit" | "preview" | "both") => {
    if (!file) return
    if (view === "preview" && finding) control.closeFind()
    control.setFileView(file.id, view === "both" ? { view: single, both: true } : { view, both: false })
  }

  const readAgain = useRef(again)
  readAgain.current = again
  const comparison = useRef<CompareHandle | null>(null)
  const giveKeyboard = () => {
    if (comparing.current) {
      wanted.current = false
      body.current?.focus({ preventScroll: true })
      return comparison.current?.focus()
    }
    if (pdf.current) {
      wanted.current = false
      return pdf.current.focus()
    }
    if (modeNow.current === "preview") {
      wanted.current = false
      return (preview.current ?? body.current)?.focus({ preventScroll: true })
    }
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
          const selection = getSelection()
          const outside = selection && preview.current?.contains(selection.anchorNode) ? selection.toString() : ""
          if (editor.current && modeNow.current !== "preview") return outside || editor.current.selection()
          return outside || (selection && body.current?.contains(selection.anchorNode) ? selection.toString() : "")
        },
        find: (query, direction) => (pdf.current ?? editor.current)?.find(query, direction) ?? { index: -1, count: 0 },
        findCount: () => (pdf.current ?? editor.current)?.findCount() ?? { index: -1, count: 0 },
        endFind: () => (pdf.current ?? editor.current)?.endFind(),
        zoom: (step) => {
          pdf.current?.zoom(step)
          return pdf.current !== null
        },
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
    // Finding is done in the text.
    else if (modeNow.current === "preview") show("edit")
  }, [finding])
  // The keyboard goes along when what had it goes out of sight.
  useLayoutEffect(() => {
    const at = document.activeElement
    if (control.focusedPane() === id && (at === document.body || body.current?.contains(at)) && !control.store.getState().finding) giveKeyboard()
  }, [mode, compared])
  useEffect(() => {
    if (finding && compared) control.closeFind()
  }, [finding, compared])
  /** To a page of a PDF, and to a line of anything else. */
  const goToLine = () => {
    if (mode === "preview") show("edit")
    setGoing(true)
  }

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    control.focusPane(id)
    setMenu({ x: event.clientX, y: event.clientY })
  }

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
      else if (compared) control.endCompare(file!.id)
      else control.backToTerminal(id)
    } else if (letter === "s") {
      // There the choice is made by its buttons.
      if (!compared) save()
    }
    else if (letter === "w" && file) void control.closeFile(id, file.id).then((result) => control.report(result))
    else if (letter === "f" && !compared) control.openFind(id)
    else if (letter === "h" && editable) {
      setReplacing(true)
      control.openFind(id)
    } else if (letter === "g" && (shown || paged)) goToLine()
    else if (ctrlKey && !shiftKey && (key === "PageDown" || key === "PageUp") && pane?.files && open.length > 1) {
      const next = open[(pane.files.active + (key === "PageDown" ? 1 : open.length - 1)) % open.length]
      control.showFile(id, next.id)
    }
    else if (key === "F3" && !ctrlKey) {
      if (finding) control.find(id, control.store.getState().findText, shiftKey ? "previous" : "next")
      else control.openFind(id)
    } else return
    event.preventDefault()
  }

  const ending = shown ? endingOf(shown.text) : "\n"
  const offline = file?.offline && `${file.server} isn’t connected`
  const notes = paged
    ? [offline, "PDF", sizeText(paged.size)].filter(Boolean)
    : image
    ? [offline, image.mime.replace("image/", "").toUpperCase(), picture, sizeText(image.size)].filter(Boolean)
    : shown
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
  const tint = (part: number) => mix(background, foreground, part)
  // Diagrams follow the theme through these, without being drawn again.
  const diagram = {
    "--pele-bg": background,
    "--pele-fg": foreground,
    "--pele-fg-on-light": dark ? background : foreground,
    "--pele-fg-on-dark": dark ? foreground : background,
    "--pele-muted": tint(0.68),
    "--pele-line": tint(0.68),
    "--pele-surface": tint(0.07),
    "--pele-surface-alt": tint(0.03),
    "--pele-border": tint(0.35),
    "--pele-accent": blue,
    "--pele-critical": red,
    "--pele-font": "var(--font-sans)",
    "--pele-font-mono": fontOf(family),
    ...Object.fromEntries([blue, yellow, green, red, cyan, magenta, mix(blue, foreground, 0.5), mix(yellow, foreground, 0.5)].map((colour, at) => [`--pele-series-${at + 1}`, colour])),
  }
  const colours = { ...diagram, background, color: foreground, "--file-paper": background, "--match": matchColor(theme, dark), "--current-match": currentFill, "--current-text": currentText, "--caret": palette.terminal.cursor, "--selection": palette.terminal.selection, ...syntax } as CSSProperties
  const folder = file ? (folderOf(file.path) ?? "") : ""
  const open = pane?.files?.open ?? []
  // Too narrow for a tab to hold a name: the header names the file, and its menu has the others.
  const tabbed = open.length > 1 && width >= 192
  /** What the menu of one open file offers. `close` is what closing it is called there. */
  const fileItems = (target: string, close: string) => {
    const ref = open.find((other) => other.id === target)
    if (!ref) return []
    const move = (to: "split" | "tab") => control.report(control.moveFile(id, target, to))
    return [
      { label: "Copy path", run: () => void control.copyText(ref.path).then((result) => control.report(result)) },
      { label: "Move to a split on the right", disabled: open.length < 2, run: () => move("split") },
      { label: "Move to a new tab", disabled: open.length < 2 && alone, run: () => move("tab") },
      "divider" as const,
      { label: close, run: () => void control.closeFile(id, target).then((result) => control.report(result)) },
      { label: "Close the others", disabled: open.length < 2, run: () => void control.closeOtherFiles(id, target).then((result) => control.report(result)) },
    ]
  }

  return (
    <section ref={section} aria-label="File" style={style} className="@container absolute flex flex-col">
      {pane?.files && tabbed && <FileTabs pane={id} files={pane.files} width={width} onMenu={(file, point) => setFileMenu({ ...point, file })} />}
      {file && (
        <header onMouseDown={keepFocus} className="flex h-10 shrink-0 items-center gap-2 border-b pr-2 pl-4 @max-[12rem]:gap-1 @max-[12rem]:pl-2">
          {file.unsaved && !tabbed && <span role="img" aria-label="Not saved" title="Not saved" className="size-2 shrink-0 rounded-full bg-peach" />}
          <p className="flex min-w-0 flex-1 items-baseline gap-2" title={`${file.path} on ${file.server ?? "this computer"}`}>
            {!tabbed && <bdi className="max-w-full shrink-0 truncate text-label">{fileName(file.path)}</bdi>}
            <span className={cn("min-w-0 truncate text-caption text-muted-foreground", !tabbed && "@max-[12rem]:hidden")}>
              <bdi>{file.server ?? "This computer"}</bdi> · <bdi>{file.server === null ? placeIn({ server: null, cwd: folder }, home) : folder}</bdi>
            </span>
          </p>
          {kind && !compared && width >= 192 && width < NAMED && (
            <Button variant="ghost" size="icon" aria-label={mode === "preview" ? "Edit" : "Preview"} title={mode === "preview" ? "Edit" : "Preview"} onClick={() => show(mode === "preview" ? "edit" : "preview")}>
              {mode === "preview" ? <Pencil /> : <Eye />}
            </Button>
          )}
          {kind && !compared && width >= NAMED && (
            <div role="group" aria-label="View" className="flex shrink-0 gap-1">
              {(
                [
                  ["edit", "Edit", Pencil],
                  ["preview", "Preview", Eye],
                  ...(width >= WIDE ? [["both", "Both", Columns2] as const] : []),
                ] as const
              ).map(([view, label, Icon]) => (
                <Button key={view} variant="ghost" size="row" className={cn("px-2", mode === view && "bg-muted")} aria-pressed={mode === view} onClick={() => show(view)}>
                  <Icon />
                  {label}
                </Button>
              ))}
            </div>
          )}
          {(shown || paged) && !compared && width >= 192 && (
            <Button variant="ghost" size="icon" aria-label="Find" title={findKeys ? `Find (${findKeys})` : "Find"} onClick={() => control.openFind(id)}>
              <Search />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label="File menu"
            title="File menu"
            onClick={({ currentTarget }) => {
              const { right, bottom } = currentTarget.getBoundingClientRect()
              setFileMenu({ x: right, y: bottom, file: file.id })
            }}
          >
            <Ellipsis />
          </Button>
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
          {compared && file ? (
            <div className="flex min-h-0 flex-1" style={{ "--line": `${Math.round(size * 1.5)}px`, "--code": `${size}px`, "--file-font": fontOf(family), fontVariantLigatures: ligatures ? "normal" : "none" } as CSSProperties}>
              <Compare.View
                key={file.id}
                ref={(handle) => {
                  comparison.current = handle
                }}
                pane={id}
                file={file}
                width={width}
              />
            </div>
          ) : shown && file ? (
            <div className="relative flex min-h-0 flex-1" style={{ "--line": `${Math.round(size * 1.5)}px` } as CSSProperties}>
              {/* Out of sight it keeps its size, and with it the place in the text. */}
              <div
                inert={mode === "preview"}
                className={cn("flex min-h-0 flex-col py-2", mode === "both" ? "w-1/2 border-r" : "w-full", mode === "preview" && "invisible absolute inset-0")}
                style={{ fontFamily: fontOf(family), fontSize: size, fontWeight: weight, fontVariantLigatures: ligatures ? "normal" : "none" }}
              >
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
                  onText={(doc) => setText({ id: file.id, doc })}
                  font={`${family} ${weight} ${size}`}
                />
              </div>
              {kind && mode !== "edit" && text?.id === file.id && (
                <div className={cn("flex min-h-0 flex-col font-sans", mode === "both" ? "w-1/2" : "w-full")} style={{ fontSize: size + 1, "--code": `${size}px`, fontVariantLigatures: ligatures ? "normal" : "none" } as CSSProperties}>
                  <Preview.View
                    key={file.id}
                    ref={(element) => {
                      preview.current = element
                      if (element && modeNow.current === "preview" && document.activeElement === body.current) element.focus({ preventScroll: true })
                    }}
                    pane={id}
                    file={file}
                    text={text.doc}
                  />
                </div>
              )}
            </div>
          ) : paged && file ? (
            <Pdf.View
              key={file.id}
              ref={(handle) => {
                pdf.current = handle
                // It loads after the pane was given the keyboard.
                if (handle && document.activeElement === body.current) handle.focus()
              }}
              pane={id}
              file={file}
              version={paged.version}
              onPlace={(place) => setPlace(place ? { ...place, id: file.id } : undefined)}
            />
          ) : image && file ? (
            <Picture key={file.id} mime={image.mime} data={image.data} name={fileName(file.path)} onSize={setPicture} />
          ) : !read && file && file.server !== null ? (
            // Only shown once it takes a moment.
            <p role="status" className="m-auto max-w-full animate-[enter_150ms_ease-out_300ms_both] p-4 text-center font-sans text-ui wrap-anywhere text-muted-foreground">
              Loading from <bdi>{file.server}</bdi>…
            </p>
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
            aria-label={paged ? "Go to page" : "Go to line"}
            placeholder={paged ? "Go to page" : "Go to line"}
            inputMode="numeric"
            onBlur={() => setGoing(false)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return
              event.preventDefault()
              setGoing(false)
              const number = Number.parseInt(event.currentTarget.value, 10) || 1
              if (!pdf.current) return editor.current?.goTo(number)
              pdf.current.goTo(number)
              pdf.current.focus()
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
          {shown && mode !== "preview" && !compared && (
            <button type="button" title="Go to line (Ctrl+G)" className="h-6 shrink-0 rounded-sm px-1 tabular-nums hover:text-foreground @max-xs:hidden" onClick={goToLine}>
              Line {cursor.line}, column {cursor.column}
            </button>
          )}
          {at && (
            <>
              <button type="button" title="Go to page (Ctrl+G)" className="h-6 shrink-0 rounded-sm px-1 tabular-nums hover:text-foreground" onClick={goToLine}>
                Page {at.page} of {at.pages}
              </button>
              <div className="flex shrink-0 items-center @max-xs:hidden">
                <Button variant="ghost" size="icon" className="size-mini" aria-label="Zoom out" title="Zoom out" onClick={() => pdf.current?.zoom(-1)}>
                  <Minus />
                </Button>
                <button type="button" title="Fit the width" className="h-6 w-11 rounded-sm tabular-nums hover:text-foreground" onClick={() => pdf.current?.zoom("reset")}>
                  {at.percent}%
                </button>
                <Button variant="ghost" size="icon" className="size-mini" aria-label="Zoom in" title="Zoom in" onClick={() => pdf.current?.zoom(1)}>
                  <Plus />
                </Button>
              </div>
            </>
          )}
          {file?.offline && (
            <Button variant="ghost" size="row" onClick={reconnect}>
              Reconnect
            </Button>
          )}
          {editable && !compared && file?.unsaved && file.stale === "changed" && (
            <Button variant="ghost" size="row" title="See what changed on disk" onClick={() => control.report(control.compareFile(file.id))}>
              Compare
            </Button>
          )}
          {editable && !compared && !file?.offline && (file?.unsaved || file?.stale) && (
            <Button variant="ghost" size="row" title="Save (Ctrl+S)" disabled={file.saving} onClick={save}>
              <Save />
              Save
            </Button>
          )}
        </footer>
      )}
      <PointMenu
        point={fileMenu}
        align="end"
        onClose={() => {
          setFileMenu(null)
          control.focusPane(id)
        }}
        items={
          fileMenu
            ? [
                ...(tabbed || open.length < 2
                  ? []
                  : [...open.flatMap((other) => (other.id === fileMenu.file ? [] : [{ label: `${other.unsaved ? "• " : ""}${nameAmong(other, open)}`, run: () => void control.showFile(id, other.id) }])), "divider" as const]),
                ...fileItems(fileMenu.file, "Close"),
              ]
            : []
        }
      />
      <PointMenu
        point={menu}
        onClose={() => {
          setMenu(null)
          control.focusPane(id)
        }}
        items={[
          ...(kind ? [{ label: mode === "preview" ? "Edit" : "Preview", run: () => show(mode === "preview" ? "edit" : "preview") }, "divider" as const] : []),
          ...(editable && mode !== "preview"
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
          ...(editable && mode !== "preview" ? [{ label: "Paste", run: paste }] : []),
          { label: "Select all", disabled: !shown, run: () => editor.current?.selectAll() },
          { label: "Find", action: "find", disabled: !shown && !paged, run: () => control.openFind(id) },
          { label: paged ? "Go to page" : "Go to line", disabled: !shown && !paged, run: goToLine },
          ...(editable ? [{ label: "Save", disabled: !file?.unsaved, run: save }] : []),
          ...(file ? ["divider" as const, ...fileItems(file.id, "Close this file")] : []),
          "divider",
          ...placeItems(control, id, tab),
        ]}
      />
    </section>
  )
}
