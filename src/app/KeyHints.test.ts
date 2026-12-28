import { afterEach, expect, test } from "bun:test"
import type { ActionId } from "@/control/actions"
import type { AppState } from "@/control/store"
import { placeOf } from "./KeyHints"

const { matchMedia: realMatch } = globalThis
afterEach(() => void Object.assign(globalThis, { matchMedia: realMatch }))

test("a hint stands beside its icon, wherever the button is", () => {
  const places = (tabLayout: string, sidebar: boolean, tool: string | null = null, small = false) => {
    Object.assign(globalThis, { matchMedia: () => ({ matches: small }) })
    const actions: ActionId[] = ["tab1", "newTab", "openSwitcher", "openSettings", "toggleAi"]
    return actions.map((action) => placeOf(action, { settings: { tabLayout, sidebar }, tool } as unknown as AppState))
  }
  const topBar: ReturnType<typeof placeOf>[] = ["end", "below", "below", "below", "before"]
  const inSidebar: ReturnType<typeof placeOf>[] = ["end", "before", "end", "end", "before"]
  expect(places("top", true)).toEqual(topBar)
  expect(places("left", true)).toEqual(inSidebar)
  expect(places("left", false)).toEqual(topBar)
  expect(places("left", true, "ai")).toEqual(inSidebar)
  expect(places("left", true, "ai", true)).toEqual(topBar)
})
