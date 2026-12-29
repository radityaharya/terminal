import { useEffect, useState } from "react"
import { useControl } from "../context"
import { useBack } from "./back"

/** What a long press offers, as a phone's own text toolbar does, above the finger. */
export function SelectionBar({ pane, host }: { pane: string; host: React.RefObject<HTMLDivElement | null> }) {
  const control = useControl()
  const [at, setAt] = useState<{ x: number; y: number; selected: boolean } | null>(null)
  useBack(at !== null, () => setAt(null))
  useEffect(() => {
    const element = host.current
    if (!element) return
    const held = (event: Event) => {
      const { x, y } = (event as CustomEvent<{ x: number; y: number }>).detail
      setAt({ x, y, selected: control.hasSelection(pane) })
    }
    const gone = () => setAt(null)
    element.addEventListener("touch-held", held)
    element.addEventListener("touchstart", gone, { capture: true, passive: true })
    return () => {
      element.removeEventListener("touch-held", held)
      element.removeEventListener("touchstart", gone, { capture: true })
    }
  }, [control, host, pane])
  if (!at) return null
  const act = (label: string, run: () => void) => (
    <button
      type="button"
      // The keyboard stays as it is.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        setAt(null)
        run()
      }}
      className="h-11 px-4 text-ui active:bg-hover"
    >
      {label}
    </button>
  )
  return (
    <div role="toolbar" aria-label="Selection" style={{ left: Math.min(Math.max(at.x, 110), innerWidth - 110), // Above the finger, or below it where above would be off the screen or on the bar.
      top: at.y > 130 ? at.y - 68 : at.y + 28 }} className="fixed z-30 flex -translate-x-1/2 animate-enter overflow-hidden rounded-full bg-card shadow-float">
      {at.selected && act("Copy", () => void control.copySelection(pane, { clear: true }).then((result) => control.report(result)))}
      {act("Paste", () => void control.paste(pane).then((result) => control.report(result)))}
      {act("Select all", () => {
        control.report(control.selectAll(pane))
        setAt({ ...at, selected: true })
      })}
    </div>
  )
}
