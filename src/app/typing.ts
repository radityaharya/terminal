import type { Control } from "@/control/control"

const FIELD = "textarea, input:not([type=checkbox], [type=radio], [type=range], [type=color])"
const POPUP = "[role=dialog], [role=alertdialog], [role=listbox], [role=menu]"

type Press = Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">

/** Not Tab, which moves on from the text, nor what copies it or selects more of it. */
export const isTyped = ({ key, ctrlKey, shiftKey, altKey, metaKey }: Press) =>
  !ctrlKey && !altKey && !metaKey && !(shiftKey && /^(Arrow|Page|Home$|End$)/.test(key)) && !["Tab", "Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "NumLock"].includes(key)

let place = (): HTMLElement | null => null

/** The field or terminal that typed text goes to, while the keyboard is on selected text or nowhere. */
export const placeOfTyping = () => place()

/**
 * A click in text that can be selected takes the keyboard away from where someone types. A plain click gives it
 * back at once. With text selected that would drop the selection, so then the next typed key does.
 */
export function keepTyping(control: Control): () => void {
  /** The field or terminal that had the keyboard last. */
  let last: HTMLElement | null = null
  let text: Element | null = null

  const isAway = () => {
    const at = document.activeElement
    return !at || at === document.body || (text !== null && at instanceof HTMLElement && at.tabIndex === -1 && !at.matches(FIELD) && !at.closest(".terminal-host, [data-file]") && at.contains(text))
  }
  place = () => {
    const popup = document.querySelector(POPUP)
    return last?.isConnected && (!popup || popup.contains(last)) && isAway() ? last : null
  }
  const goBack = () => {
    const home = place()
    if (home) return home.focus({ preventScroll: true })
    const pane = control.focusedPane()
    if (pane && !document.querySelector(POPUP) && document.activeElement === document.body) control.focusPane(pane)
  }

  const onFocus = ({ target }: FocusEvent) => {
    if (target instanceof HTMLElement && (target.matches(FIELD) || target.closest(".terminal-host, [data-file]"))) last = target
  }
  const onMouseDown = ({ target, defaultPrevented }: MouseEvent) => {
    if (defaultPrevented) return
    text = target instanceof Element && !target.closest("button, a") ? target.closest(".select-text") : null
    // In a conversation, what is typed next is the next message. Beside a terminal, it is for that one.
    last = text?.closest("[data-tool]")?.querySelector("textarea") ?? text?.closest("section[aria-label=Terminal]")?.querySelector<HTMLElement>(".terminal-host") ?? text?.closest<HTMLElement>("[data-file]") ?? last
  }
  const onClick = () => {
    if (isAway() && (getSelection()?.isCollapsed ?? true)) goBack()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !isTyped(event) || !isAway()) return
    goBack()
    const at = document.activeElement
    // A field gets the letter from the web view. The terminal and Escape in a tool need the press itself, which went elsewhere.
    const escapes = event.key === "Escape" && event.target instanceof Node && at?.closest("[data-tool]")?.contains(event.target)
    if (!at || !(escapes || at.closest(".terminal-host")) || event.isComposing || ["Dead", "Process"].includes(event.key)) return
    event.preventDefault()
    at.dispatchEvent(new KeyboardEvent("keydown", event))
  }

  document.addEventListener("focusin", onFocus)
  document.addEventListener("mousedown", onMouseDown)
  document.addEventListener("click", onClick)
  document.addEventListener("keydown", onKeyDown)
  return () => {
    place = () => null
    document.removeEventListener("focusin", onFocus)
    document.removeEventListener("mousedown", onMouseDown)
    document.removeEventListener("click", onClick)
    document.removeEventListener("keydown", onKeyDown)
  }
}
