import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react"
import { type ReactNode, useState } from "react"
import { toggleLatch, useLatch } from "@/engine/latch"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "./context"
import { MenuButton, TabsButton, useSideways } from "./PhoneBar"
import { buzz } from "./phone/buzz"

type Key = { label: ReactNode; name: string } & ({ send: string } | { hold: "ctrl" | "alt" })

/** What a phone keyboard lacks or buries, the most used first. */
const KEYS: Key[] = [
  { label: "esc", name: "Escape", send: "\x1b" },
  { label: "tab", name: "Tab", send: "\t" },
  { label: "ctrl", name: "Control", hold: "ctrl" },
  { label: <ArrowLeft />, name: "Left", send: "\x1b[D" },
  { label: <ArrowDown />, name: "Down", send: "\x1b[B" },
  { label: <ArrowUp />, name: "Up", send: "\x1b[A" },
  { label: <ArrowRight />, name: "Right", send: "\x1b[C" },
  { label: "^C", name: "Interrupt", send: "\x03" },
  { label: "/", name: "Slash", send: "/" },
  { label: "-", name: "Dash", send: "-" },
  { label: "|", name: "Pipe", send: "|" },
  { label: "~", name: "Tilde", send: "~" },
  { label: "alt", name: "Alt", hold: "alt" },
  { label: "^D", name: "End of input", send: "\x04" },
  { label: "^Z", name: "Suspend", send: "\x1a" },
  { label: "^R", name: "Search history", send: "\x12" },
]

/** The keys above the phone's keyboard. Pressing one leaves that keyboard as it was, up or down. */
export function TouchKeys() {
  const control = useControl()
  const localShells = useApp((state) => state.localShells)
  const held = useLatch()
  /** Where a finger went down, so that dragging the row along presses nothing. */
  const [from] = useState({ x: 0 })
  const sideways = useSideways()
  if (localShells) return null
  const row = (
    <div role="toolbar" aria-label="Keys" className="flex min-w-0 flex-1 touch-pan-x overflow-x-auto [&::-webkit-scrollbar]:hidden">
      {KEYS.map((key) => {
        const on = "hold" in key && held[key.hold]
        return (
          <button
            key={key.name}
            type="button"
            aria-label={key.name}
            aria-pressed={"hold" in key ? on : undefined}
            // Kept from taking the focus, which would put the keyboard away.
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={(event) => (from.x = event.clientX)}
            onClick={(event) => {
              if (event.detail > 0 && Math.abs(event.clientX - from.x) > 8) return
              buzz()
              if ("hold" in key) return toggleLatch(key.hold)
              const pane = control.focusedPane()
              if (pane) control.report(control.typeKey(pane, key.send))
            }}
            className={cn(
              "grid h-11 min-w-11 shrink-0 grow place-items-center px-2 font-mono text-ui text-muted-foreground select-none active:bg-hover active:text-foreground [&_svg]:size-4",
              on && "bg-primary text-primary-foreground active:bg-primary active:text-primary-foreground",
            )}
          >
            {key.label}
          </button>
        )
      })}
    </div>
  )
  return (
    <div className="flex shrink-0 border-t">
      {sideways && <TabsButton />}
      {row}
      {sideways && <MenuButton />}
    </div>
  )
}
