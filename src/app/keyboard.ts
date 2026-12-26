import { ACTIONS, type Action, type ActionId, runAction } from "@/control/actions"
import type { Control } from "@/control/control"
import { Sequencer, shortcutOf } from "@/control/shortcuts"

/** While a field has focus, keys that edit text or move in the terminal belong to the field. */
const worksInFields = (id: ActionId) => {
  const { group } = ACTIONS[id] as Action
  return group === "App" || group === "Tabs" || id === "find"
}

const inField = (target: EventTarget | null) =>
  target instanceof HTMLElement && !target.closest(".terminal-host") && target.matches("input, textarea, [contenteditable]")

/** Watches every key press before the terminal sees it. Returns a function that stops. */
export function listenForShortcuts(control: Control): () => void {
  const { store } = control
  /** Presses handed back to the terminal, which must not start a sequence again. */
  const handedBack = new WeakSet<Event>()
  let first: KeyboardEvent | undefined

  const sequencer = new Sequencer({
    waiting: (pressed) => store.setState({ pressed }),
    timedOut: (action) => {
      if (runAction(control, action) || !first) return
      const again = new KeyboardEvent("keydown", first)
      handedBack.add(again)
      first.target?.dispatchEvent(again)
    },
  })
  sequencer.use(store.getState().settings)
  const stopFollowing = store.subscribe((state, before) => {
    if (state.settings !== before.settings) sequencer.use(state.settings)
  })

  const onKeyDown = (event: KeyboardEvent) => {
    const { question, recording, pressed } = store.getState()
    if (question || recording || event.isComposing || handedBack.has(event)) return
    const keys = shortcutOf(event)
    if (!keys) return
    if (!pressed) first = event
    const step = sequencer.press(keys)
    if (step.type === "pass" || step.type === "literal") return
    let used = step.type === "taken" || !step.pass
    if (step.type === "run") {
      const allowed = step.actions.filter((id) => !inField(event.target) || worksInFields(id))
      const ran = allowed.map((id) => runAction(control, id))
      if (!ran.includes(true)) used = pressed !== null && !step.pass
    }
    if (!used) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const cancel = () => sequencer.cancel()

  window.addEventListener("keydown", onKeyDown, true)
  window.addEventListener("mousedown", cancel, true)
  window.addEventListener("blur", cancel)
  return () => {
    stopFollowing()
    sequencer.cancel()
    window.removeEventListener("keydown", onKeyDown, true)
    window.removeEventListener("mousedown", cancel, true)
    window.removeEventListener("blur", cancel)
  }
}
