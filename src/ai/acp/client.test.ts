import { expect, test } from "bun:test"
import { AcpError, Client } from "./client"

function made(request: (method: string) => Promise<unknown> | undefined = () => undefined) {
  const sent: Record<string, unknown>[] = []
  const told: string[] = []
  const client = new Client(async (line) => void sent.push(JSON.parse(line)), { request, notify: (method) => void told.push(method) })
  const receive = (message: object) => client.receive(JSON.stringify(message))
  return { client, sent, told, receive }
}

test("answers reach the question they belong to", async () => {
  const { client, sent, told, receive } = made()
  const first = client.ask("one", {})
  const second = client.ask("two", {})
  expect(sent.map((message) => message.id)).toEqual([1, 2])
  client.receive("not a message")
  receive({ method: "news", params: {} })
  receive({ id: 2, error: { code: -32000, message: "Log in" } })
  receive({ id: 1, result: "done" })
  expect(await first).toBe("done")
  expect(await second.catch((error: AcpError) => [error.message, error.code])).toEqual(["Log in", -32000])
  expect(told).toEqual(["news"])
})

test("what the other side asks is answered, also when we don't know it", async () => {
  const { sent, receive } = made((method) => (method === "known" ? Promise.resolve({ fine: true }) : undefined))
  receive({ id: "a", method: "known" })
  receive({ id: "b", method: "unknown" })
  await Promise.resolve()
  await Promise.resolve()
  expect(sent).toContainEqual({ jsonrpc: "2.0", id: "a", result: { fine: true } })
  expect(sent).toContainEqual({ jsonrpc: "2.0", id: "b", error: { code: -32601, message: "Method not found" } })
})

test("nothing waits for a side that is gone", async () => {
  const { client, sent } = made()
  const open = client.ask("one", {})
  client.end("Gone.")
  client.tell("two", {})
  expect(await open.catch((error: Error) => error.message)).toBe("Gone.")
  expect(await client.ask("three", {}).catch((error: Error) => error.message)).toBe("Gone.")
  expect(sent).toHaveLength(1)
})
