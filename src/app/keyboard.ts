import { flushSync } from "react-dom"
import { ACTIONS, type Action, type ActionId, runAction } from "@/control/actions"
import type { Control } from "@/control/control"
import { Sequencer, shortcutOf } from "@/control/shortcuts"
import { canRun } from "./KeyHints"
import { placeOfTyping } from "./typing"

/** While a field has focus, keys that edit text or move in the terminal belong to the field. */
const worksInFields = (id: ActionId) => {
  const { group } = ACTIONS[id] as Action
  return group === "App" || group === "Tabs" || id === "find"
}

/** These open, close or toggle something, so holding their keys does it once. Moving, scrolling and typing go on. */
const ONCE: ActionId[] = ["newTab", "closeTab", "closeOtherTabs", "closeTabsLeft", "closeTabsRight", "closeAllTabs", "duplicateTab", "movePaneToTab", "reopenTab", "renameTab", "lastTab", "splitRight", "splitDown", "closePane", "maximizePane", "restartPane", "find"]
const runsOnce = (id: ActionId) => ONCE.includes(id) || (ACTIONS[id] as Action).group === "App"

/** Every text field selects by word and redoes with these, so there they are never a shortcut. */
const EDITS_TEXT = ["Ctrl+Shift+Left", "Ctrl+Shift+Right", "Ctrl+Shift+Z"]

/** Every text field selects with these, so a prompt with something typed gets them too. Other programs and an empty line leave them to the app. */
const SELECTS_AT_PROMPT = [...["Left", "Right", "Up", "Down", "Home", "End"].map((key) => `Shift+${key}`), ...["Left", "Right", "Home", "End"].map((key) => `Ctrl+Shift+${key}`)]

function selectsAtPrompt(control: Control, target: EventTarget | null, keys: string): boolean {
  if (!SELECTS_AT_PROMPT.includes(keys) || !(target instanceof Element && target.closest(".terminal-host"))) return false
  const line = control.store.getState().panes[control.focusedPane() ?? ""]?.line
  return line === "text" || line === "selected"
}

/** The search and the list of commands stay open for these. Everything else would happen behind them. */
const STAYS: ActionId[] = ["openSwitcher", "openCommands", "findFile", "openSettings", "toggleFullscreen"]

/** Settings cover the terminal, so nothing may happen in it unseen. Tabs come back into view first, and what looks open is what closes. */
function runInView(control: Control, id: ActionId, giveKey: () => void): boolean {
  // Without that tab the program gets the key, and nothing is closed for it.
  if (id.startsWith("tab") && !canRun(id, control.store.getState())) return false
  const { view: { type }, toolFull } = control.store.getState()
  if (type === "terminal") return toolFull ? runBehind(control, id, giveKey) : runAction(control, id, giveKey)
  if (type !== "settings") {
    if (STAYS.includes(id)) return runAction(control, id, giveKey)
    flushSync(() => (id === "closeTab" ? control.closeSearch() : control.showTerminal()))
    return id === "closeTab" || runAction(control, id, giveKey)
  }
  const { group } = ACTIONS[id] as Action
  // On screen first: a terminal that appears takes the keyboard, also from a field that the action opened.
  if (group === "Tabs") flushSync(() => control.showTerminal())
  else if (group !== "App" && !ZOOMS.includes(id)) return false
  return id === "closeTab" || runAction(control, id, giveKey)
}

/** A tool covers the terminal. Nothing is typed into it, and going to a tab or pane shows it first. */
function runBehind(control: Control, id: ActionId, giveKey: () => void): boolean {
  const { group } = ACTIONS[id] as Action
  if (group === "Terminal" || group === "Typing") return false
  // What looks open is what closes.
  if (id === "closeTab" || id === "closePane") flushSync(() => control.showTerminal())
  else {
    if (group === "Tabs" || group === "Panes") flushSync(() => control.showTerminal())
    return runAction(control, id, giveKey)
  }
  return true
}

const ZOOMS: ActionId[] = ["zoomIn", "zoomOut", "resetZoom"]

/** In a file, the keys for panes and zoom work as they do in a terminal. */
const worksInFiles = (id: ActionId) => (ACTIONS[id] as Action).group === "Panes" || ZOOMS.includes(id)

const inFile = (target: EventTarget | null) => target instanceof Element && target.closest("[data-file]") !== null

const inField = (target: EventTarget | null) =>
  target instanceof HTMLElement && !target.closest(".terminal-host") && target.matches("input, textarea, [contenteditable]")

/** What is selected in the app's own fields and texts, while one of them has the keyboard. */
function selectedText(control: Control, target: EventTarget | null): string {
  if (target instanceof Element && target.closest(".terminal-host")) return ""
  // An editor only draws what is in sight, so it says itself what is selected.
  const file = target instanceof Element ? target.closest("[data-file]")?.getAttribute("data-file") : null
  const chosen = file ? control.readSelection(file) : null
  if (chosen?.ok && chosen.value) return chosen.value
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
    return target.type === "password" ? "" : target.value.slice(target.selectionStart ?? 0, target.selectionEnd ?? 0)
  return getSelection()?.toString() ?? ""
}

/** Watches every key press before the terminal sees it. Returns a function that stops. */
export function listenForShortcuts(control: Control): () => void {
  const { store } = control
  /** Presses handed back to the terminal, which must not start a sequence again. */
  const handedBack = new WeakSet<Event>()
  let first: KeyboardEvent | undefined

  /** Gives a key press to the terminal after all. */
  const giveBack = (event: KeyboardEvent) => () => {
    const again = new KeyboardEvent("keydown", event)
    handedBack.add(again)
    event.target?.dispatchEvent(again)
  }

  const sequencer = new Sequencer({
    waiting: (pressed) => store.setState({ pressed }),
    timedOut: (action) => {
      if (!first) return
      const giveKey = giveBack(first)
      if (!runInView(control, action, giveKey)) giveKey()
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
    if (!pressed && selectsAtPrompt(control, event.target, keys)) return
    if (!pressed) first = event
    const step = sequencer.press(keys)
    if (step.type === "pass" || step.type === "literal") return
    let used = step.type === "taken" || !step.pass
    if (step.type === "run" && !(event.repeat && step.actions.every(runsOnce))) {
      const text = step.actions.some((id) => id === "copy" || id === "copyOrInterrupt") && selectedText(control, event.target)
      if (text) {
        event.preventDefault()
        event.stopImmediatePropagation()
        void control.copyText(text).then((result) => control.report(result))
        return
      }
      // Selected text can't take what is pasted, so it goes where typed text would.
      const place = placeOfTyping()
      if (step.actions.some((id) => id === "paste" || id === "pasteOrGiveKey")) place?.focus({ preventScroll: true })
      const at = place ?? event.target
      const allowed = step.actions.filter((id) => !inField(at) || ((worksInFields(id) || (inFile(at) && worksInFiles(id))) && !EDITS_TEXT.includes(keys)))
      const ran = allowed.map((id) => runInView(control, id, giveBack(event)))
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
