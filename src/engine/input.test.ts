import { expect, test } from "bun:test"
import { InputQueue } from "./input"

const bytes = (text: string) => new TextEncoder().encode(text)
const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

function open() {
  const sent: string[] = []
  const queue = new InputQueue(async (data, reply) => {
    await Promise.resolve()
    sent.push(new TextDecoder().decode(data) + (reply ? " (reply)" : ""))
  })
  const clipboard = Promise.withResolvers<string>()
  const paste = (text: string | Promise<string> = clipboard.promise) => queue.hold(text, (ready) => ready && queue.add(bytes(`<${ready}>`)))
  return { queue, sent, clipboard, paste, type: (text: string) => queue.add(bytes(text)) }
}

test("what is typed after a paste waits for a slow clipboard", async () => {
  const { sent, clipboard, paste, type } = open()
  type("a")
  const pasting = paste()
  type("\r")
  type("b")
  await settled()
  expect(sent).toEqual(["a"])
  clipboard.resolve("text")
  await pasting
  await settled()
  expect(sent.join("")).toBe("a<text>\rb")
})

test("two pastes keep their places, whichever is read first", async () => {
  const { sent, clipboard, paste, type } = open()
  const first = paste()
  type("1")
  await paste(Promise.resolve("second"))
  type("2")
  await settled()
  expect(sent).toEqual([])
  clipboard.resolve("first")
  await first
  await settled()
  expect(sent.join("")).toBe("<first>1<second>2")
})

test("an empty or failing clipboard only lets the keys go", async () => {
  const { sent, clipboard, paste, type } = open()
  const failing = paste()
  type("x")
  clipboard.reject(new Error("no clipboard"))
  await expect(failing).rejects.toThrow("no clipboard")
  await paste("")
  type("y")
  await settled()
  expect(sent.join("")).toBe("xy")
})

test("the terminal's own answers don't wait for a paste", async () => {
  const { queue, sent, clipboard, paste, type } = open()
  const pasting = paste()
  type("k")
  queue.add(bytes("answer"), true)
  await settled()
  expect(sent).toEqual(["answer (reply)"])
  clipboard.resolve("text")
  await pasting
  await settled()
  expect(sent.slice(1).join("")).toBe("<text>k")
})

test("a paste for a program that has ended is dropped", async () => {
  const { queue, sent, clipboard, paste, type } = open()
  const pasting = paste()
  type("old")
  queue.clear()
  type("new")
  clipboard.resolve("text")
  await pasting
  await settled()
  expect(sent).toEqual(["new"])
})

test("empty waits for a paste and everything after it", async () => {
  const { queue, clipboard, paste, type, sent } = open()
  const pasting = paste()
  type("z")
  let empty = false
  const waiting = queue.empty().then(() => {
    empty = true
  })
  await settled()
  expect(empty).toBe(false)
  clipboard.resolve("text")
  await pasting
  await waiting
  expect(sent.join("")).toBe("<text>z")
})
