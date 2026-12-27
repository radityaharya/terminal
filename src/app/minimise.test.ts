import { expect, test } from "bun:test"
import { minimise, untilShown } from "./minimise"

const soon = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function waits() {
  let shown = false
  void untilShown().then(() => {
    shown = true
  })
  await soon()
  return !shown
}

test("work waits from the minimise button until the window is back", async () => {
  const page = new EventTarget()
  expect(await waits()).toBe(false)
  minimise(async () => {}, page)
  expect(await waits()).toBe(true)
  page.dispatchEvent(new Event("focus"))
  expect(await waits()).toBe(false)
})

test("a window that couldn't be minimised holds nothing up", async () => {
  minimise(() => Promise.reject(new Error("no")), new EventTarget())
  await soon()
  expect(await waits()).toBe(false)
})
