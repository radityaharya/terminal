import { expect, test } from "bun:test"
import type { Result } from "@/control/result"
import { saveAi } from "./aiSave"

function server(fails?: "address" | "key") {
  const calls: string[] = []
  const answer = (part: "address" | "key") => async (value: string): Promise<Result> => {
    calls.push(`${part} ${value}`)
    return part === fails ? { ok: false, error: { code: "failed", message: "no" } } : { ok: true, value: undefined }
  }
  return { calls, save: { address: answer("address"), key: answer("key") } }
}

test("one press saves the address before the key, and only what changed", async () => {
  const both = server()
  expect(await saveAi(both.save, "", "http://a/v1", "secret")).toEqual({ address: true, key: true })
  expect(both.calls).toEqual(["address http://a/v1", "key secret"])
  const key = server()
  await saveAi(key.save, "http://a/v1", "http://a/v1", "secret")
  expect(key.calls).toEqual(["key secret"])
  const address = server()
  expect(await saveAi(address.save, "http://a/v1", "http://b/v1", " ")).toEqual({ address: true, key: false })
  expect(address.calls).toEqual(["address http://b/v1"])
})

test("no key is saved when the address wasn't", async () => {
  const fails = server("address")
  expect(await saveAi(fails.save, "", "http://a/v1", "secret")).toMatchObject({ address: false, key: false })
  expect(fails.calls).toEqual(["address http://a/v1"])
})
