import type { Palette, Theme } from "@/ipc/bindings"

/** Themes for the unit tests. The app gets the real default theme from Rust. */
const palette = (ground: string, text: string): Palette => ({
  interface: {
    background: ground, panel: ground, card: ground, muted: ground, foreground: text, mutedForeground: text, border: text, input: text,
    primary: text, primaryForeground: ground, brand: "#c9f25d", brandForeground: "#16140f", brandText: text, brandOnPrimary: "#486100",
    ring: text, peach: "#ffb38a", success: "#6fd08f", destructive: "#c2410c", destructiveText: text,
  },
  terminal: { foreground: text, background: ground, cursor: text, cursorText: ground, selection: "#3a382f", colors: Array<string>(16).fill("#6b665a") },
})

export const madeTheme = (id: string, name: string, change: Partial<Theme> = {}): Theme => ({
  id, name, dark: palette("#12110e", "#f3f1ea"), light: palette("#f5f3ee", "#16140f"), font: null, ...change,
})
