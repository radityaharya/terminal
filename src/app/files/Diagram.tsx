import { useEffect, useRef, useState } from "react"
import { detectType, load, mount, type Mounted, type MountOptions, PeleError } from "pele/lazy"
import { DRAW_TIME, leaveRoom, takeRoom, tryDrawing } from "./draw"
import { mistakeIn } from "./links"

/** Diagrams come from files that nobody vouched for: nothing in one is followed or fetched. */
const OPTIONS: MountOptions = { links: false, images: false, zoom: false }

/** The SVG is in the page to take its colours. A shadow keeps its ids and class names apart from the app's. */
const STYLE = ":host { display: block; contain: paint } svg { display: block; margin-inline: auto }"

const NOT_DRAWN = {
  slow: `This diagram takes more than ${DRAW_TIME / 1000} seconds to draw, so it isn’t drawn.`,
  large: "This diagram is too large to draw.",
  full: "This diagram isn’t drawn, as the ones before it are already as much as can be shown.",
}

let count = 0

export default function Diagram({ source }: { source: string }) {
  const host = useRef<HTMLDivElement>(null)
  const drawing = useRef<Mounted>(null)
  const [id] = useState(() => `diagram-${++count}`)
  const [shown, setShown] = useState<{ source: string; mistake?: string }>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let wanted = true
    const gone = new AbortController()
    // Drawing can't be interrupted here, so each one is tried first where it can.
    void tryDrawing({ source, options: { links: false, images: false } }, gone.signal).then(async (outcome) => {
      if (!wanted) return
      if (outcome === "unloaded") return setFailed(true)
      const not = outcome === "slow" ? outcome : takeRoom(id, outcome.size)
      if (not) {
        drawing.current?.destroy()
        drawing.current = null
        host.current?.shadowRoot?.replaceChildren()
        leaveRoom(id)
        return setShown({ source, mistake: NOT_DRAWN[not] })
      }
      await load(detectType(source))
      if (!wanted) return
      const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" })
      if (drawing.current) drawing.current.update(source)
      else {
        const style = document.createElement("style")
        style.textContent = STYLE
        const container = document.createElement("div")
        root.replaceChildren(style, container)
        drawing.current = mount(container, source, OPTIONS)
      }
      const { error } = drawing.current
      setShown({ source, mistake: error ? mistakeIn(error instanceof PeleError ? error.line : 0, String((error as Error).message ?? error)) : undefined })
    }).catch(() => wanted && setFailed(true))
    return () => {
      wanted = false
      gone.abort()
    }
  }, [source, id])
  useEffect(
    () => () => {
      drawing.current?.destroy()
      drawing.current = null
      leaveRoom(id)
    },
    [id],
  )

  if (failed) return <p className="text-muted-foreground">Diagrams couldn’t be loaded. Restart the app and try again.</p>
  return (
    <div className="flex flex-col gap-2">
      {!shown && <p className="text-muted-foreground">Drawing…</p>}
      {shown?.mistake && (
        <>
          <p className="text-destructive-text">{shown.mistake}</p>
          <pre dir="ltr" className="overflow-x-auto rounded-lg bg-current/5 p-3 font-mono text-(length:--code) whitespace-pre">{shown.source}</pre>
        </>
      )}
      <div ref={host} data-diagram className={shown?.mistake ? "h-0 overflow-hidden" : "overflow-x-auto"} />
    </div>
  )
}
