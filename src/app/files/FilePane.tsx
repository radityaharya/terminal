import { Files, Search } from "lucide-react"
import { type CSSProperties, type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Control } from "@/control/control"
import { fileName, folderOf, frontFile, type FileRef } from "@/control/files"
import type { Result } from "@/control/result"
import { isDark, paletteOf, settingsInUse, type Tab, themeOf } from "@/control/store"
import type { FileRead } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { currentMatch, matchColor } from "@/theme/theme"
import { useApp, useControl, useKeys } from "../context"
import { placeIn } from "../filter"
import { FindBar } from "../FindBar"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { fontOf } from "../settings/Sample"
import { keepFocus } from "../tabs"
import { sizeText } from "./text"
import { type TextHandle, TextView } from "./TextView"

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
  }, [control, file?.id, asked])
  return {
    read: file && (loaded?.id === file.id ? loaded.read : control.textOf(file.id)),
    again: () => setAsked((asked) => ({ ...asked, times: asked.times + 1 })),
    showStart: () => file && setAsked(({ times }) => ({ times: times + 1, head: file.id })),
  }
}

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
  const size = useApp((state) => Math.min(48, Math.max(6, settingsInUse(state).fontSize + state.zoom)))
  const palette = useApp(paletteOf)
  const theme = useApp(themeOf)
  const dark = useApp(isDark)
  const findKeys = useKeys("find")
  const body = useRef<HTMLDivElement>(null)
  const text = useRef<TextHandle>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const [others, setOthers] = useState<MenuPoint | null>(null)
  const [clipped, setClipped] = useState(false)
  const file = frontFile(pane?.files ?? null)
  const { read, again, showStart } = useRead(file)

  const readAgain = useRef(again)
  readAgain.current = again
  useEffect(
    () =>
      control.attachView(id, {
        focus: () => body.current?.focus({ preventScroll: true }),
        reload: () => readAgain.current(),
        selection: () => {
          const selection = getSelection()
          return selection && body.current?.contains(selection.anchorNode) ? selection.toString() : ""
        },
        find: (query, direction) => text.current?.find(query, direction) ?? { index: -1, count: 0 },
        findCount: () => text.current?.findCount() ?? { index: -1, count: 0 },
        endFind: () => text.current?.endFind(),
      }),
    [control, id],
  )

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    control.focusPane(id)
    setMenu({ x: event.clientX, y: event.clientY })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const { key, ctrlKey, shiftKey, altKey, metaKey } = event
    if (shiftKey || altKey || metaKey) return
    if (key === "Escape" && !ctrlKey) {
      if (finding) control.closeFind()
      else control.backToTerminal(id)
    } else if (ctrlKey && key.toLowerCase() === "a") text.current?.selectAll()
    else if (ctrlKey || !text.current?.scrollKey(key)) return
    event.preventDefault()
  }

  const shown = read?.ok && read.value.type === "text" ? read.value : null
  const notes = shown ? ["Read-only", shown.encoding === "windows1252" && "Windows-1252", shown.cut && "Only the first 1 MB is shown", clipped && "Very long lines are cut short"].filter(Boolean) : []
  const [currentFill, currentText] = currentMatch(palette, dark)
  const { background, foreground } = palette.terminal
  const colours = { background, color: foreground, "--file-paper": background, "--match": matchColor(theme, dark), "--current-match": currentFill, "--current-text": currentText } as CSSProperties
  const folder = file ? (folderOf(file.path) ?? "") : ""
  const open = pane?.files?.open ?? []

  return (
    <section aria-label="File" style={style} className="@container absolute flex flex-col">
      {file && (
        <header onMouseDown={keepFocus} className="flex h-10 shrink-0 items-center gap-2 border-b pr-2 pl-4 @max-[12rem]:gap-1 @max-[12rem]:pl-2">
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
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={body}
          data-file={id}
          tabIndex={-1}
          onFocus={() => control.notePaneFocus(id)}
          onKeyDown={onKeyDown}
          onContextMenu={onContextMenu}
          style={colours}
          className={cn("flex min-h-0 flex-1 flex-col outline-none transition-opacity", dimmed && "opacity-70")}
        >
          {shown && file ? (
            <div className="flex min-h-0 flex-1 flex-col py-2" style={{ fontFamily: fontOf(family), fontSize: size, fontWeight: weight }}>
              <TextView key={file.id} ref={text} file={file} text={shown.text} height={Math.round(size * 1.5)} onClipped={setClipped} />
            </div>
          ) : (
            (read || !file) && (
              <div className="m-auto flex max-h-full max-w-full flex-col items-center gap-2 overflow-y-auto p-4 text-center font-sans text-ui @max-[12rem]:p-2">
                <p className="max-w-full wrap-anywhere select-text">{read ? whyNot(read) : "The files this pane had open couldn’t be read from the last session."}</p>
                {read?.ok && read.value.type === "large" && <Button onClick={showStart}>Show it</Button>}
              </div>
            )
          )}
        </div>
        {finding && <FindBar pane={id} file />}
      </div>
      {notes.length > 0 && (
        <p role="status" title={notes.join(". ")} className="shrink-0 truncate border-t px-4 py-1 text-caption text-muted-foreground @max-[12rem]:px-2">
          {notes.join(" · ")}
        </p>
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
          {
            label: "Copy",
            action: "copy",
            disabled: !menu || !control.hasSelection(id),
            run: () => void control.copySelection(id).then((result) => control.report(result)),
          },
          { label: "Select all", disabled: !shown, run: () => text.current?.selectAll() },
          { label: "Find", action: "find", disabled: !shown, run: () => control.openFind(id) },
          "divider",
          ...placeItems(control, id, tab),
        ]}
      />
    </section>
  )
}
