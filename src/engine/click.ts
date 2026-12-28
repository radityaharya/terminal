/** Runs `act` once it is clear that a click was a single one: nothing else was pressed within the system's double-click time. */
export function singleClick(target: EventTarget, time: Promise<number>, act: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelled = false
  const cancel = () => {
    cancelled = true
    clearTimeout(timer)
    target.removeEventListener("mousedown", cancel, true)
    target.removeEventListener("keydown", cancel, true)
  }
  target.addEventListener("mousedown", cancel, true)
  target.addEventListener("keydown", cancel, true)
  void time.then((milliseconds) => {
    if (cancelled) return
    timer = setTimeout(() => {
      cancel()
      act()
    }, milliseconds)
  })
  return cancel
}
