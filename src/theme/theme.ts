import type { InterfaceColors, Palette, Theme } from "@/ipc/bindings"
import { contrast } from "../../vendor/ghostty-web/lib/renderer/contrast"

export const DEFAULT_THEME = "default"

type InterfaceKey = keyof InterfaceColors
export type TerminalKey = Exclude<keyof Palette["terminal"], "colors">

/** What each colour is for, in the user's words and in the editor's order. */
export const INTERFACE_GROUPS: { name: string; colors: [InterfaceKey, string][] }[] = [
  {
    name: "Surfaces and edges",
    colors: [
      ["background", "Page"],
      ["panel", "Window and sidebars"],
      ["card", "Menus and fields"],
      ["muted", "Selected items"],
      ["border", "Lines"],
      ["input", "Control edges"],
    ],
  },
  {
    name: "Text and buttons",
    colors: [
      ["foreground", "Text"],
      ["mutedForeground", "Quiet text"],
      ["primary", "Buttons"],
      ["primaryForeground", "Text on buttons"],
      ["brandOnPrimary", "Switch knob"],
      ["ring", "Focus ring"],
    ],
  },
  {
    name: "Highlight and states",
    colors: [
      ["brand", "Highlight"],
      ["brandForeground", "Text on highlight"],
      ["brandText", "Links"],
      ["peach", "Attention"],
      ["success", "Running"],
      ["destructive", "Delete buttons"],
      ["destructiveText", "Errors"],
    ],
  },
]
export const TERMINAL_COLORS: [TerminalKey, string][] = [
  ["foreground", "Text"],
  ["background", "Background"],
  ["cursor", "Cursor"],
  ["cursorText", "Text under the cursor"],
  ["selection", "Selection"],
]
const ANSI = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"]
export const ANSI_COLORS = [...ANSI, ...ANSI.map((name) => `Bright ${name.toLowerCase()}`)]

const INTERFACE_KEYS = INTERFACE_GROUPS.flatMap(({ colors }) => colors.map(([key]) => key))

export const isColor = (text: string) => /^#[0-9a-f]{6}$/i.test(text)
const channels = (color: string) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))
const alpha = (color: string, amount: number) => `rgba(${channels(color).join(", ")}, ${amount})`
const number = (color: string) => Number.parseInt(color.slice(1), 16)
export const contrastOf = (a: string, b: string) => contrast(number(a), number(b))

export function mix(from: string, to: string, share: number): string {
  const target = channels(to)
  return `#${channels(from)
    .map((value, index) => Math.round(value + (target[index] - value) * share).toString(16).padStart(2, "0"))
    .join("")}`
}

/** The fill and text of the find match in use. It has to stand out from the terminal and be read, in any theme. */
export function currentMatch({ interface: colors, terminal }: Palette, dark: boolean): [fill: string, text: string] {
  const lime: [string, string] = [colors.brand, colors.brandForeground]
  const olive: [string, string] = [colors.brandText, colors.panel]
  const clear = ([fill, text]: [string, string]) => contrastOf(fill, terminal.background) >= 3 && contrastOf(fill, text) >= 4.5
  return (dark ? [lime, olive] : [olive, lime]).find(clear) ?? [terminal.foreground, terminal.background]
}

/** A match that isn't the current one: the system's first heat step, or the same idea in a theme's own colours. */
export function matchColor(theme: Theme, dark: boolean) {
  if (theme.id === DEFAULT_THEME) return dark ? "#555e37" : "#b5bda0"
  const { interface: colors, terminal } = dark ? theme.dark : theme.light
  return mix(terminal.background, colors.brandText, 0.37)
}

/** The tokens a theme sets. The rest, such as spacing and radius, stay the default theme's. */
export function tokensOf({ interface: colors }: Palette, dark: boolean): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const key of INTERFACE_KEYS) tokens[`--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`] = colors[key]
  return {
    ...tokens,
    "--hover": alpha(colors.foreground, dark ? 0.07 : 0.06),
    "--brand-halo": alpha(colors.brand, dark ? 0.35 : 0.55),
    "--chart-1": colors.foreground,
    "--chart-2": colors.brandText,
    "--chart-rest": colors.input,
    ...(dark && { "--shadow-float": `0 18px 40px -12px rgba(0, 0, 0, 0.7), 0 0 0 1px ${colors.border}` }),
  }
}

/** Colours the page. The default theme's own come from tokens.css, so nothing is set for it. */
export function paint(theme: Theme, dark: boolean) {
  const { dataset, style } = document.documentElement
  dataset.theme = dark ? "dark" : "light"
  const tokens = theme.id === DEFAULT_THEME ? {} : tokensOf(dark ? theme.dark : theme.light, dark)
  for (const name of [...style]) if (name.startsWith("--") && !(name in tokens)) style.removeProperty(name)
  for (const [name, value] of Object.entries(tokens)) style.setProperty(name, value)
}

/** Below this nobody can read it. Rust refuses the same in a file. */
const READABLE = 2
export type Problem = { dark: boolean; text: string; blocks: boolean }

/** Pairs that are hard to read, worst first. The wanted ratios are the default theme's. */
export function problemsOf(theme: Theme): Problem[] {
  const names = Object.fromEntries(INTERFACE_GROUPS.flatMap(({ colors }) => colors)) as Record<InterfaceKey, string>
  const found = [true, false].flatMap((dark) => {
    const { interface: ui, terminal } = dark ? theme.dark : theme.light
    const pair = (text: InterfaceKey, ground: InterfaceKey, wanted = 4.5) => ({
      dark, ratio: contrastOf(ui[text], ui[ground]), wanted, what: `“${names[text]}” on “${names[ground]}”`,
      vital: ["foreground", "primaryForeground"].includes(text) || (text === "mutedForeground" && ground === "panel"),
    })
    return [
      ...(["background", "panel", "card", "muted"] as const).map((ground) => pair("foreground", ground)),
      ...(["background", "panel", "card"] as const).map((ground) => pair("mutedForeground", ground)),
      pair("primaryForeground", "primary"),
      pair("brandForeground", "brand"),
      pair("brandText", "background"),
      pair("destructiveText", "background"),
      pair("input", "background", 3),
      pair("ring", "background", 3),
      { dark, ratio: contrastOf("#ffffff", ui.destructive), wanted: 4.5, what: "White on “Delete buttons”", vital: false },
      { dark, ratio: contrastOf(terminal.foreground, terminal.background), wanted: 4.5, what: "Terminal text on its background", vital: true },
    ]
  })
  return found
    .filter(({ ratio, wanted }) => ratio < wanted)
    .sort((a, b) => a.ratio / a.wanted - b.ratio / b.wanted)
    .map(({ dark, ratio, wanted, what, vital }) => ({
      dark,
      blocks: vital && ratio < READABLE,
      text: `${what} is hard to read in ${dark ? "dark" : "light"}: contrast ${(Math.floor(ratio * 10) / 10).toFixed(1)}, needs ${wanted}.`,
    }))
}

/** Characters nobody sees, which Rust refuses in a name. */
const HIDDEN = /[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu
export const MAX_NAME = 60
export const plainName = (name: string) => [...name.replace(HIDDEN, "")].slice(0, MAX_NAME).join("")
/** Fonts whose names a theme file can hold. */
export const isPlainFont = (family: string) => /^[\p{L}\p{N} \-_.+&]{1,80}$/u.test(family)

/** The name, with a number behind it if it is taken. */
export function freeName(name: string, taken: string[]): string {
  if (!taken.includes(name)) return name
  for (let count = 2; ; count++) {
    const next = `${[...name].slice(0, MAX_NAME - 4).join("").trim()} ${count}`
    if (!taken.includes(next)) return next
  }
}

export const sameLook = (a: Theme, b: Theme) =>
  JSON.stringify([a.dark, a.light, a.font]) === JSON.stringify([b.dark, b.light, b.font])
