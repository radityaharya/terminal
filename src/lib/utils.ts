import { createCn } from "cn/config"

/** Joins classes; the later one wins. Knows our text sizes, which it would otherwise take for colours. */
export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: ["key", "caption", "label", "meta", "ui", "sub"] }] } },
})
