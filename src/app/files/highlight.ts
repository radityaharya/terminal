import { HighlightStyle } from "@codemirror/language"
import { type Tag, tagHighlighter, tags as t } from "@lezer/highlight"

/** The colours of code, in the editor and in previews. They come from the terminal's theme, through variables of the pane. */
const COLOURS: [Tag[], string, string][] = [
  [[t.keyword, t.modifier, t.operatorKeyword, t.self, t.atom, t.bool], "var(--syn-keyword)", "text-(--syn-keyword)"],
  [[t.string, t.special(t.string), t.regexp, t.inserted], "var(--syn-string)", "text-(--syn-string)"],
  [[t.number, t.unit, t.constant(t.name), t.changed], "var(--syn-number)", "text-(--syn-number)"],
  [[t.function(t.variableName), t.function(t.propertyName), t.definition(t.propertyName), t.labelName, t.tagName, t.heading], "var(--syn-function)", "text-(--syn-function)"],
  [[t.typeName, t.className, t.namespace, t.attributeName, t.url, t.link], "var(--syn-type)", "text-(--syn-type)"],
  [[t.comment, t.meta], "var(--syn-comment)", "text-(--syn-comment)"],
  [[t.invalid, t.deleted], "var(--syn-error)", "text-(--syn-error)"],
]

export const editorColours = HighlightStyle.define([
  ...COLOURS.map(([tag, color]) => ({ tag, color })),
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: [t.strong, t.heading], fontWeight: "bold" },
])

export const previewColours = tagHighlighter(COLOURS.map(([tag, , name]) => ({ tag, class: name })))
