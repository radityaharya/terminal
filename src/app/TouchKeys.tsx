import { Button } from "@/components/ui/button"
import { useApp, useControl } from "./context"

/** What a phone's keyboard doesn't have and a shell needs. */
const KEYS: [label: string, key: string, name?: string][] = [
  ["Esc", "Escape"],
  ["Tab", "Tab"],
  ["^C", "Ctrl+C", "Control C"],
  ["^D", "Ctrl+D", "Control D"],
  ["^Z", "Ctrl+Z", "Control Z"],
  ["^R", "Ctrl+R", "Control R"],
  ["←", "Left", "Left arrow"],
  ["↓", "Down", "Down arrow"],
  ["↑", "Up", "Up arrow"],
  ["→", "Right", "Right arrow"],
]

export function TouchKeys() {
  const control = useControl()
  const localShells = useApp((state) => state.localShells)
  if (localShells) return null
  const press = (key: string) => {
    const pane = control.focusedPane()
    if (pane) void control.sendKeys(pane, [key]).then((sent) => control.report(sent))
  }
  return (
    <div role="toolbar" aria-label="Keys" className="flex shrink-0 overflow-x-auto border-t">
      {KEYS.map(([label, key, name]) => (
        // The terminal keeps the keyboard, so the one on screen stays up.
        <Button key={key} variant="ghost" aria-label={name} className="min-w-11 flex-1" onPointerDown={(event) => event.preventDefault()} onClick={() => press(key)}>
          {label}
        </Button>
      ))}
    </div>
  )
}
