/** A finger may wander this far and still be a tap. */
const TAP = 8
/** Slower than this, in pixels a millisecond, a lifted finger leaves the text where it is. */
const FLING = 0.3
/** What is left of a fling's speed after each millisecond. */
const DECAY = 0.996
/** A finger that rested this long before lifting didn't flick. */
const RESTED = 80

/**
 * Makes a finger scroll the terminal, which only knows the wheel. Each row passed becomes one turn
 * of the wheel, so history, full-screen programs and programs that take the mouse all follow.
 * A tap is left alone and opens the keyboard. A drag doesn't. Returns what stops a fling.
 */
export function scrollByTouch(element: HTMLElement, rowHeight: () => number): () => void {
  let finger: { id: number; target: EventTarget; x: number; from: number; y: number; time: number; speed: number; dragging: boolean } | null = null
  let rest = 0
  let frame = 0

  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
  }
  /** `down` is how far the finger went, which shows what is further up. */
  const move = (down: number, target: EventTarget, x: number, y: number) => {
    const row = rowHeight()
    rest += down
    while (Math.abs(rest) >= row) {
      const step = Math.sign(rest) * row
      rest -= step
      target.dispatchEvent(new WheelEvent("wheel", { deltaY: -step, clientX: x, clientY: y, bubbles: true, cancelable: true }))
    }
  }
  const fling = (speed: number, target: EventTarget, x: number, y: number) => {
    let before = performance.now()
    const next = (now: number) => {
      const passed = Math.max(0, now - before)
      before = now
      speed *= DECAY ** passed
      move(speed * passed, target, x, y)
      frame = Math.abs(speed) > 0.05 ? requestAnimationFrame(next) : 0
    }
    frame = requestAnimationFrame(next)
  }

  element.addEventListener(
    "touchstart",
    (event) => {
      // A touch that stops a fling is no tap.
      const stopped = frame !== 0
      stop()
      const touch = event.changedTouches[0]
      finger = event.touches.length === 1 ? { id: touch.identifier, target: event.target as EventTarget, x: touch.clientX, from: touch.clientY, y: touch.clientY, time: event.timeStamp, speed: 0, dragging: stopped } : null
      rest = 0
    },
    { capture: true, passive: true },
  )
  element.addEventListener(
    "touchmove",
    (event) => {
      const touch = [...event.changedTouches].find((touch) => touch.identifier === finger?.id)
      if (!finger || !touch) return
      if (!finger.dragging && Math.abs(touch.clientY - finger.from) < TAP) return
      finger.dragging = true
      event.preventDefault()
      const down = touch.clientY - finger.y
      finger.speed = down / Math.max(1, event.timeStamp - finger.time)
      finger.y = touch.clientY
      finger.time = event.timeStamp
      move(down, finger.target, finger.x, touch.clientY)
    },
    { capture: true, passive: false },
  )
  const lift = (event: TouchEvent) => {
    if (!finger || ![...event.changedTouches].some((touch) => touch.identifier === finger?.id)) return
    const { dragging, speed, time, target, x, y } = finger
    finger = null
    if (!dragging) return
    // Before the terminal sees it, which would open the keyboard.
    event.preventDefault()
    event.stopPropagation()
    if (event.type === "touchend" && Math.abs(speed) > FLING && event.timeStamp - time < RESTED) fling(speed, target, x, y)
  }
  element.addEventListener("touchend", lift, { capture: true, passive: false })
  element.addEventListener("touchcancel", lift, { capture: true, passive: false })
  return stop
}
