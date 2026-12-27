import { expect, test } from "bun:test"
import { hexOf, hsvOf } from "@/lib/color"
import { contrastOf, currentMatch, freeName, isPlainFont, mix, plainName, problemsOf, tokensOf } from "./theme"
import { madeTheme } from "./made"

test("colours survive the picker's own way of writing them", () => {
  for (const color of ["#000000", "#ffffff", "#c9f25d", "#16140f", "#0000ff", "#ff0001", "#7059c4", "#123456", "#808080"]) expect(hexOf(hsvOf(color))).toBe(color)
  expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080")
})

test("a theme sets its colours, and the washes made from them", () => {
  const theme = madeTheme("own", "Own")
  const tokens = tokensOf(theme.dark, true)
  expect(tokens["--panel"]).toBe("#12110e")
  expect(tokens["--brand-on-primary"]).toBe("#486100")
  expect(tokens["--hover"]).toBe("rgba(243, 241, 234, 0.07)")
  expect(tokensOf(theme.light, false)["--hover"]).toBe("rgba(22, 20, 15, 0.06)")
  // Only plain colours reach the page.
  for (const [name, value] of Object.entries(tokens)) if (name !== "--shadow-float") expect(value).toMatch(/^(#[0-9a-f]{6}|rgba\([\d., ]+\))$/)
})

test("text that can't be read is named, and blocks saving only when it is really gone", () => {
  const theme = madeTheme("own", "Own")
  expect(problemsOf(theme).some(({ blocks }) => blocks)).toBe(false)
  const faint = structuredClone(theme)
  faint.dark.interface.foreground = "#605e58"
  expect(problemsOf(faint).find(({ text }) => text.startsWith("“Text” on “Page”"))).toMatchObject({ dark: true, blocks: false })
  faint.dark.interface.foreground = "#171613"
  expect(problemsOf(faint)[0]).toMatchObject({ dark: true, blocks: true })
})

test("the find match in use stands out in any theme", () => {
  const { dark, light } = madeTheme("own", "Own")
  expect(currentMatch(dark, true)).toEqual([dark.interface.brand, dark.interface.brandForeground])
  expect(contrastOf(currentMatch(light, false)[0], light.terminal.background)).toBeGreaterThanOrEqual(3)
  const pale = structuredClone(light)
  Object.assign(pale.interface, { brand: "#c9f25d", brandForeground: "#16140f", brandText: "#486100", panel: "#fbfaf7" })
  Object.assign(pale.terminal, { background: "#fbfaf7", foreground: "#16140f" })
  expect(currentMatch(pale, false)).toEqual(["#486100", "#fbfaf7"])
  pale.interface.brandText = "#c9f25d"
  expect(currentMatch(pale, false)).toEqual(["#16140f", "#fbfaf7"])
})

test("names stay free, short and visible", () => {
  expect(freeName("Dusk", ["Dawn"])).toBe("Dusk")
  expect(freeName("Dusk", ["Dusk", "Dusk 2"])).toBe("Dusk 3")
  expect(freeName("x".repeat(60), ["x".repeat(60)]).length).toBeLessThanOrEqual(60)
  expect(plainName("a\u202eb\nc")).toBe("abc")
  expect(isPlainFont("JetBrainsMono Nerd Font")).toBe(true)
  expect(isPlainFont('x"; src: url(y)')).toBe(false)
})
