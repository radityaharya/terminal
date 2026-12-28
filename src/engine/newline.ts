/** What Shift+Enter sends at an open zsh prompt, which `zshenv` binds to a new line. */
export const NEW_LINE = "\x1b[27;2;13~"

type Press = Pick<KeyboardEvent, "type" | "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">

export const isShiftEnter = ({ type, key, ctrlKey, shiftKey, altKey, metaKey }: Press) =>
  type === "keydown" && key === "Enter" && shiftKey && !ctrlKey && !altKey && !metaKey
