import { useEffect, useRef } from "react"

/**
 * Android's Back button takes the web view back in its history, or leaves the app when there is
 * none. While something is open over the terminal, one entry is kept there for Back to take.
 */
const layers: { close(): void }[] = []
let armed = false
/** The entry is being taken back by us, so what follows is not a press. */
let leaving = false
let queued = false

function sync() {
  if (queued) return
  queued = true
  // After the frame's changes, so that one layer taking another's place moves nothing.
  setTimeout(() => {
    queued = false
    if (leaving) return
    if (layers.length && !armed) {
      armed = true
      history.pushState({ layer: true }, "")
    } else if (!layers.length && armed) {
      armed = false
      leaving = true
      history.back()
    }
  })
}

let listening = false
function listen() {
  if (listening) return
  listening = true
  addEventListener("popstate", () => {
    if (leaving) leaving = false
    else {
      armed = false
      layers.at(-1)?.close()
    }
    sync()
  })
}

/** While `open`, Back calls `close` instead of leaving. The one opened last is closed first. */
export function useBack(open: boolean, close: () => void) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    listen()
    const layer = { close: () => latest.current() }
    layers.push(layer)
    sync()
    return () => {
      layers.splice(layers.indexOf(layer), 1)
      sync()
    }
  }, [open])
}
