import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { DRAW_TIME, draw, leaveRoom, takeRoom } from "./draw"
import { mistakeIn } from "./links"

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
  const [id] = useState(() => `diagram-${++count}`)
  /** The last drawing stays while the next one is made, so that typing doesn't make it blink. */
  const [shown, setShown] = useState<{ source: string; svg?: string; mistake?: string }>()
  const [failed, setFailed] = useState(false)
  /** A diagram is laid out to fit, where it can be. Unknown until it is measured. */
  const [width, setWidth] = useState<number>()

  useLayoutEffect(() => {
    const at = host.current
    if (!at) return
    setWidth(at.clientWidth)
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => at.clientWidth > 0 && setWidth(at.clientWidth), 200)
    })
    observer.observe(at)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [failed])

  useEffect(() => {
    if (width === undefined) return
    const gone = new AbortController()
    const style = getComputedStyle(host.current!)
    const options = {
      // Diagrams come from files that nobody vouched for: nothing in one is followed or fetched.
      links: false,
      images: false,
      idPrefix: `${id}-`,
      fontFamily: style.getPropertyValue("--pele-font").trim() || undefined,
      fontFamilyMono: style.getPropertyValue("--pele-font-mono").trim() || undefined,
      maxWidth: width || undefined,
    }
    void draw({ source, options }, gone.signal).then((drawn) => {
      if (gone.signal.aborted) return
      if (drawn === "unloaded") return setFailed(true)
      const not = drawn === "slow" ? drawn : "svg" in drawn ? takeRoom(id, drawn.svg.length) : null
      const mistake = not ? NOT_DRAWN[not] : drawn !== "slow" && "reason" in drawn ? mistakeIn(drawn.line, drawn.reason) : undefined
      if (mistake) leaveRoom(id)
      setShown({ source, mistake, svg: !mistake && drawn !== "slow" && "svg" in drawn ? drawn.svg : undefined })
    })
    return () => gone.abort()
  }, [source, width, id])

  useLayoutEffect(() => {
    if (!shown) return
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" })
    if (shown.svg === undefined) return root.replaceChildren()
    const style = document.createElement("style")
    style.textContent = STYLE
    const drawing = document.createElement("div")
    drawing.innerHTML = shown.svg
    root.replaceChildren(style, drawing)
  }, [shown])
  useEffect(() => () => leaveRoom(id), [id])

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
