/** A finger may wander this far and still be a tap. */
const TAP = 8
/** Slower than this, in pixels a millisecond, a lifted finger leaves the text where it is. */
const FLING = 0.3
/** What is left of a fling's speed after each millisecond. */
const DECAY = 0.996
/** A finger that rested this long before lifting didn't flick. */
const RESTED = 80
/** A finger held still this long selects, as in other apps. */
const HOLD = 450

/**
 * Makes a finger scroll the terminal, which only knows the wheel. Each row passed becomes one turn
 * of the wheel, so history, full-screen programs and programs that take the mouse all follow.
 * A tap is left alone and opens the keyboard. A drag doesn't. Held still, a finger selects the word
 * under it, and more as it then moves; `touch-held` tells where it was lifted. Returns what stops a fling.
 */
export function scrollByTouch(element: HTMLElement, rowHeight: () => number): () => void {
  let finger: { id: number; target: EventTarget; x: number; from: number; y: number; time: number; speed: number; dragging: boolean } | null = null
  let rest = 0
  let frame = 0
  let holding = 0
  let selecting: EventTarget | null = null

  const mouse = (type: string, target: EventTarget, x: number, y: number, detail = 1) =>
    target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === "mouseup" ? 0 : 1, detail, bubbles: true, cancelable: true, composed: true, view: window }))
  /** Two presses in one place select a word, as with a mouse. The second stays down, to drag from. */
  const select = (target: EventTarget, x: number, y: number) => {
    selecting = target
    mouse("mousedown", target, x, y)
    mouse("mouseup", target, x, y)
    mouse("mousedown", target, x, y, 2)
    navigator.vibrate?.(15)
  }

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
      clearTimeout(holding)
      if (finger && !stopped) {
        const { target, x, y } = finger
        holding = window.setTimeout(() => select(target, x, y), HOLD)
      }
    },
    { capture: true, passive: true },
  )
  element.addEventListener(
    "touchmove",
    (event) => {
      const touch = [...event.changedTouches].find((touch) => touch.identifier === finger?.id)
      if (!finger || !touch) return
      if (selecting) {
        event.preventDefault()
        finger.x = touch.clientX
        finger.y = touch.clientY
        mouse("mousemove", selecting, finger.x, finger.y)
        return
      }
      if (!finger.dragging && Math.hypot(touch.clientX - finger.x, touch.clientY - finger.from) < TAP) return
      clearTimeout(holding)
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
    clearTimeout(holding)
    if (selecting) {
      mouse("mouseup", selecting, x, y)
      selecting = null
      event.preventDefault()
      event.stopPropagation()
      element.dispatchEvent(new CustomEvent("touch-held", { detail: { x, y }, bubbles: true }))
      return
    }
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
