import { expect, test } from "bun:test"
import type { Pane } from "@/control/store"
import { endedText } from "./Panes"

const ended = (pane: Partial<Pane>) => endedText({ error: null, connected: false, hops: 0, exit: { code: null, signal: null }, ...pane } as Pane, true, "Example", ["Gate"])

test("a cancelled login isn't called a failed one", () => {
  expect(ended({ exit: { code: null, signal: 2 } })).toBe("Connecting to Example was cancelled.")
  expect(ended({ exit: { code: 255, signal: null } })).toContain("Couldn’t get through jump host 1 of 1, Gate.")
  expect(ended({ connected: true, hops: 1, exit: { code: null, signal: 2 } })).toBe("The connection to Example closed.")
})
