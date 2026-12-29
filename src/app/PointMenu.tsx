import { Menu } from "@base-ui/react/menu"
import { flushSync } from "react-dom"
import { Kbd } from "@/components/ui/kbd"
import { type ActionId, keysOf } from "@/control/actions"
import { cn } from "@/lib/utils"
import { useApp } from "./context"

export type MenuPoint = { x: number; y: number }
export type MenuItem = "divider" | { label: string; action?: ActionId; disabled?: boolean; /** What it takes away can’t be brought back. */ destructive?: boolean; run(): void }

/** Opened with a key from its button, a menu starts on its first entry, as one at a trigger does. */
function startOnFirst(popup: HTMLElement | null) {
  if (!popup || !document.activeElement?.matches("button:focus-visible")) return
  // Once the entries are known to the menu.
  queueMicrotask(() => popup.querySelector<HTMLElement>("[role=menuitem]:not([data-disabled])")?.focus())
}

/** A menu at a point: the pointer, or with `align` “end” the right edge of a button. */
export function PointMenu({ point, align = "start", onClose, items }: { point: MenuPoint | null; align?: "start" | "end"; onClose(): void; items: MenuItem[] }) {
  const settings = useApp((state) => state.settings)
  if (!point) return null
  // A closing menu hands the focus back in a microtask. The item runs after it, so what it opens keeps the focus.
  const choose = (run: () => void) => {
    flushSync(onClose)
    queueMicrotask(run)
  }
  const anchor = { getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) }
  return (
    <Menu.Root open onOpenChange={(open) => !open && onClose()}>
      <Menu.Portal>
        <Menu.Positioner anchor={anchor} side="bottom" align={align} className="z-50">
          <Menu.Popup ref={startOnFirst} className="corner-scrollbar max-h-(--available-height) min-w-56 animate-enter overflow-y-auto rounded-xl bg-card p-menu shadow-float outline-none">
            {items.map((item, index) => {
              if (item === "divider") return <Menu.Separator key={`divider-${index}`} className="mx-2 my-1 h-px bg-border" />
              const keys = item.action && keysOf(item.action, settings)[0]
              return (
                <Menu.Item
                  key={`${index} ${item.label}`}
                  disabled={item.disabled}
                  closeOnClick={false}
                  onClick={() => choose(item.run)}
                  className={cn("flex h-9 pointer-coarse:h-11 items-center justify-between gap-5 rounded-md px-2 text-ui outline-none data-disabled:opacity-50 data-highlighted:bg-hover", item.destructive && "text-destructive-text")}
                >
                  {item.label}
                  {keys && <Kbd keys={keys} />}
                </Menu.Item>
              )
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
