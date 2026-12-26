import { expect, test } from "bun:test"
import { padCell } from "../../vendor/ghostty-web/lib/font/metrics"
import { contrast, ensureContrast } from "../../vendor/ghostty-web/lib/renderer/contrast"
import { ligatureRuns } from "../../vendor/ghostty-web/lib/renderer/ligatures"
import type { GhosttyCell } from "../../vendor/ghostty-web/lib/types"

const row = (text: string) =>
  [...text].map((char) => ({ codepoint: char.codePointAt(0), grapheme_len: 0 }) as GhosttyCell)

test("symbols that look alike are shaped together, letters are not", () => {
  const runs = ligatureRuns(row("a => b != c;"), () => "same")
  expect([...new Set(runs?.values())]).toEqual([
    { start: 2, end: 3, text: "=>" },
    { start: 7, end: 8, text: "!=" },
  ])
})

test("a change of look splits a run", () => {
  const runs = ligatureRuns(row("==>>"), (_, x) => (x < 2 ? "red" : "green"))
  expect([...new Set(runs?.values())].map((run) => run.text)).toEqual(["==", ">>"])
  expect(ligatureRuns(row("=>"), () => null)).toBeUndefined()
})

test("contrast is raised only as far as asked, and hidden text stays hidden", () => {
  const raised = ensureContrast(0x333333, 0x12110e, 3)
  expect(contrast(raised, 0x12110e)).toBeGreaterThanOrEqual(3)
  expect(contrast(raised, 0x12110e)).toBeLessThan(3.3)
  expect(ensureContrast(0xf3f1ea, 0x12110e, 3)).toBe(0xf3f1ea)
  expect(ensureContrast(0x12110e, 0x12110e, 3)).toBe(0x12110e)
})

test("row padding is split around the face", () => {
  const cell = { height: 20, baseline: 15, faceY: 2, underlinePosition: 17, strikethroughPosition: 10, overlinePosition: 0 }
  expect(padCell(cell as Parameters<typeof padCell>[0], 3)).toMatchObject({ height: 23, baseline: 16 })
})
