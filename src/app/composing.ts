/** Whether a key belongs to an input method. The press that ends a word arrives after it, and only its code 229 still tells. */
export const isComposing = ({ isComposing, keyCode }: Pick<KeyboardEvent, "isComposing" | "keyCode">) => isComposing || keyCode === 229
