type Press = Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "repeat" | "isComposing">

/** Ctrl+Enter, pressed anew: one still held from before was meant for something else. */
export const isAllowKey = ({ key, ctrlKey, shiftKey, altKey, metaKey, repeat, isComposing }: Press) =>
  key === "Enter" && ctrlKey && !shiftKey && !altKey && !metaKey && !repeat && !isComposing

type Edges = { top: number; bottom: number }

/** Whether a request can be read where it is. One taller than the list counts once its end is there. */
export const isInSight = (request: Edges, list: Edges) =>
  request.bottom <= list.bottom + 1 && (request.top >= list.top - 1 || request.bottom - request.top > list.bottom - list.top)
