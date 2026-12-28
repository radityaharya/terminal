import { useEffect, useState } from "react"
import { mistakeIn, svgAddress } from "./links"

type Drawn = { address: string } | { mistake: string }

const drawn = new Map<string, Drawn>()
/** Mermaid draws one at a time. */
let queue: Promise<unknown> = Promise.resolve()
let count = 0

async function draw(source: string, dark: boolean): Promise<Drawn> {
  const { default: mermaid } = await import("mermaid")
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: dark ? "dark" : "default",
    fontFamily: "sans-serif",
    // A picture can't look up colours in the page around it.
    output: { cssVariables: false },
    suppressErrorRendering: true,
    // A diagram can't change these from inside.
    secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "fontFamily", "output"],
  })
  try {
    const { svg } = await mermaid.render(`diagram-${++count}`, source)
    const root = new DOMParser().parseFromString(svg, "text/html").querySelector("svg")!
    // A picture needs a size of its own, where the drawing says to fill what it is in.
    const [, , width, height] = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number)
    if (width && height) {
      root.setAttribute("width", String(width))
      root.setAttribute("height", String(height))
      root.removeAttribute("style")
    }
    return { address: svgAddress(new XMLSerializer().serializeToString(root)) }
  } catch (error) {
    return { mistake: mistakeIn(error) }
  }
}

export default function Diagram({ source, dark }: { source: string; dark: boolean }) {
  const key = `${dark}\n${source}`
  const [, setTimes] = useState(0)
  const [failed, setFailed] = useState(false)
  // The last drawing stays while the next one is made.
  const [last, setLast] = useState<Drawn>()
  const now = drawn.get(key) ?? last
  useEffect(() => {
    const known = drawn.get(key)
    if (known) return setLast(known)
    let wanted = true
    queue = queue.then(async () => {
      if (!wanted) return
      const made = await draw(source, dark).catch(() => null)
      if (!made) return void (wanted && setFailed(true))
      if (drawn.size >= 50) drawn.delete(drawn.keys().next().value!)
      drawn.set(key, made)
      if (wanted) {
        setLast(made)
        setTimes((times) => times + 1)
      }
    })
    return () => {
      wanted = false
    }
  }, [key])

  if (failed) return <p className="text-muted-foreground">Diagrams couldn’t be loaded. Restart the app and try again.</p>
  if (!now) return <p className="text-muted-foreground">Drawing…</p>
  if ("address" in now) return <img src={now.address} alt="Diagram" className="max-w-full self-center" />
  return (
    <div className="flex flex-col gap-2">
      <p className="text-destructive-text">{now.mistake}</p>
      <pre className="overflow-x-auto rounded-lg bg-current/8 p-3 font-mono text-(length:--code) whitespace-pre">{source}</pre>
    </div>
  )
}
