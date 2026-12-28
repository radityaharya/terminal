import { ChevronDown, X } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { type FileRef, fileName, folderOf, type Files, shownTabs } from "@/control/files"
import { cn } from "@/lib/utils"
import { useControl } from "../context"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { keepFocus } from "../tabs"

/** A tab is at least this wide, and beside the tabs stands the button for the rest. */
const TAB = 128
const MORE = 96

/** Its folder too, where another open file has the same name. */
export function nameAmong(file: FileRef, open: FileRef[]) {
  const name = fileName(file.path)
  const same = open.some((other) => other !== file && fileName(other.path) === name)
  return same ? `${fileName(folderOf(file.path) ?? "")}/${name}` : name
}

export function FileTabs({ pane, files, width, onMenu }: { pane: string; files: Files; width: number; onMenu: (file: string, point: MenuPoint) => void }) {
  const control = useControl()
  const [more, setMore] = useState<MenuPoint | null>(null)
  const { open, active } = files
  const shown = shownTabs(open.length, active, Math.floor((width - MORE) / TAB))
  const close = (file: FileRef) => void control.closeFile(pane, file.id).then((result) => control.report(result))

  return (
    <div onMouseDown={keepFocus} className="flex h-10 shrink-0 items-center gap-1 px-2 pt-1">
      <div role="tablist" aria-label="Open files" className="flex min-w-0 flex-1 gap-1">
        {shown.map((at) => {
          const file = open[at]
          const front = at === active
          return (
            <div
              key={file.id}
              className={cn("flex h-8 max-w-48 min-w-0 flex-1 items-center rounded-sm", front ? "bg-muted pr-1" : "hover:bg-hover")}
              onContextMenu={(event) => {
                event.preventDefault()
                onMenu(file.id, { x: event.clientX, y: event.clientY })
              }}
              onAuxClick={(event) => event.button === 1 && close(file)}
            >
              <button
                type="button"
                role="tab"
                aria-selected={front}
                title={`${file.path} on ${file.server ?? "this computer"}`}
                className={cn("flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-left text-ui", !front && "text-muted-foreground")}
                onClick={() => void control.showFile(pane, file.id)}
              >
                {file.unsaved && <span role="img" aria-label="Not saved" className="size-2 shrink-0 rounded-full bg-peach" />}
                <bdi className="truncate">{nameAmong(file, open)}</bdi>
              </button>
              {front && (
                <Button variant="ghost" size="icon" className="size-mini shrink-0" aria-label={`Close ${fileName(file.path)}`} title="Close (Ctrl+W)" onClick={() => close(file)}>
                  <X />
                </Button>
              )}
            </div>
          )
        })}
      </div>
      {shown.length < open.length && (
        <Button
          variant="ghost"
          size="row"
          className="shrink-0 px-2"
          onClick={({ currentTarget }) => {
            const { right, bottom } = currentTarget.getBoundingClientRect()
            setMore({ x: right, y: bottom })
          }}
        >
          {open.length - shown.length} more
          <ChevronDown />
        </Button>
      )}
      <PointMenu
        point={more}
        align="end"
        onClose={() => {
          setMore(null)
          control.focusPane(pane)
        }}
        items={open.flatMap((file, at) => (shown.includes(at) ? [] : [{ label: `${file.unsaved ? "• " : ""}${nameAmong(file, open)}`, run: () => void control.showFile(pane, file.id) }]))}
      />
    </div>
  )
}
