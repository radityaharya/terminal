import { type CSSProperties, type MouseEvent, useEffect, useRef, useState } from "react"
import type { Control } from "@/control/control"
import { fileName, frontFile } from "@/control/files"
import type { Tab } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "../context"
import { type MenuPoint, PointMenu } from "../PointMenu"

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

export function FilePane({ id, style, dimmed }: { id: string; style: CSSProperties; dimmed: boolean }) {
  const control = useControl()
  const pane = useApp((state) => state.panes[id])
  const tab = useApp((state) => state.tabs.find((other) => other.activePane === id))
  const body = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  useEffect(() => control.attachView(id, { focus: () => body.current?.focus({ preventScroll: true }) }), [control, id])
  const file = frontFile(pane?.files ?? null)

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    control.focusPane(id)
    setMenu({ x: event.clientX, y: event.clientY })
  }

  return (
    <section aria-label="File" style={style} className="@container absolute flex flex-col">
      <div
        ref={body}
        data-file={id}
        tabIndex={-1}
        onFocus={() => control.notePaneFocus(id)}
        onContextMenu={onContextMenu}
        className={cn("min-h-0 flex-1 overflow-y-auto px-4 py-3 outline-none transition-opacity @max-[12rem]:px-2", dimmed && "opacity-70")}
      >
        {file ? (
          <>
            <p dir="auto" className="text-label wrap-anywhere select-text">
              {fileName(file.path)}
            </p>
            <p className="text-caption wrap-anywhere text-muted-foreground select-text">
              <bdi>{file.server ?? "This computer"}</bdi> · <bdi>{file.path}</bdi>
            </p>
            <p className="mt-3 text-ui text-muted-foreground">Files can’t be shown yet.</p>
          </>
        ) : (
          <p className="text-ui text-muted-foreground">The files this pane had open couldn’t be read from the last session.</p>
        )}
      </div>
      <PointMenu
        point={menu}
        onClose={() => {
          setMenu(null)
          control.focusPane(id)
        }}
        items={[...placeItems(control, id, tab)]}
      />
    </section>
  )
}
