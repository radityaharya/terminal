import { untilShown } from "../minimise"

const LEAST = 2000
export const MOST = 30_000

/** How long to wait after this many failures in a row, so that a server in trouble isn't asked over and over. */
export const waitAfter = (failures: number) => Math.min(MOST, LEAST * 2 ** (failures - 1))

/** Runs something later, but not while the window is minimised or the web view draws no frames. Returns a function that calls it off. */
export function later(run: () => void, time: number): () => void {
  let on = true
  let frame = 0
  const timer = setTimeout(async () => {
    await untilShown()
    if (on) frame = requestAnimationFrame(run)
  }, time)
  return () => {
    on = false
    clearTimeout(timer)
    cancelAnimationFrame(frame)
  }
}
