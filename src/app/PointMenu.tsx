import { Menu } from "@base-ui/react/menu"
import { Kbd } from "@/components/ui/kbd"
import { type ActionId, keysOf } from "@/control/actions"
import { useApp } from "./context"

export type MenuPoint = { x: number; y: number }
export type MenuItem = "divider" | { label: string; action?: ActionId; disabled?: boolean; run(): void }

/** A menu at the pointer. */
export function PointMenu({ point, onClose, items }: { point: MenuPoint | null; onClose(): void; items: MenuItem[] }) {
  const settings = useApp((state) => state.settings)
  if (!point) return null
  const anchor = { getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) }
  return (
    <Menu.Root open onOpenChange={(open) => !open && onClose()}>
      <Menu.Portal>
        <Menu.Positioner anchor={anchor} side="bottom" align="start" className="z-50">
          <Menu.Popup className="min-w-56 animate-enter rounded-xl bg-card p-1.5 shadow-float outline-none">
            {items.map((item, index) => {
              if (item === "divider") return <Menu.Separator key={`divider-${index}`} className="mx-2 my-1.5 h-px bg-border" />
              const keys = item.action && keysOf(item.action, settings)[0]
              return (
                <Menu.Item
                  key={item.label}
                  disabled={item.disabled}
                  onClick={item.run}
                  className="flex h-9 items-center justify-between gap-6 rounded-md px-2.5 text-label outline-none data-disabled:opacity-50 data-highlighted:bg-hover"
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
