import { Drawer } from "@base-ui/react/drawer"
import { type ReactNode, type RefObject, useEffect } from "react"
import { cn } from "@/lib/utils"

/** A panel that comes up from the bottom, where the thumb is, and is pulled or tapped away. */
export function Sheet({ label, onClose, initialFocus, className, children }: { label: string; onClose(): void; initialFocus?: RefObject<HTMLElement | null>; className?: string; children: ReactNode }) {
  // A keyboard left up would take half the room the sheet comes up into.
  useEffect(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
  }, [])
  return (
    <Drawer.Root open onOpenChange={(open) => !open && onClose()}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-40 bg-scrim opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-200 data-starting-style:opacity-0 data-swiping:transition-none" />
        <Drawer.Viewport className="fixed inset-0 z-40 flex items-end justify-center">
          <Drawer.Popup
            aria-label={label}
            // Focusing a field would raise the keyboard over the sheet.
            initialFocus={initialFocus ?? false}
            finalFocus={false}
            className={cn(
              "flex max-h-[85%] w-full max-w-xl translate-y-(--drawer-swipe-movement-y) flex-col overflow-hidden rounded-t-3xl bg-card shadow-float outline-none transition-transform duration-250 ease-out data-ending-style:translate-y-full data-starting-style:translate-y-full data-swiping:transition-none",
              className,
            )}
          >
            <div aria-hidden className="mx-auto mt-2 mb-1 h-1 w-9 shrink-0 rounded-full bg-input" />
            {children}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
