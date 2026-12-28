import { expect, test } from "bun:test"
import { routeOf } from "@/control/store"
import type { Jump, Settings } from "@/ipc/bindings"
import { copyName, formatAddress, parseAddress, withTypedJump } from "./profiles"

test("addresses are read and written the same way", () => {
  for (const text of ["host", "me@host", "me@host:2222", "me@[::1]:22", "fe80::1"]) {
    const address = parseAddress(text)
    expect(address && formatAddress(address)).toBe(text)
  }
  for (const text of ["", "a b", "me@", "host:0", "host:99999", "host:x", "me@you@host", "-oX=y", "-l@host", "a;b", "$(x)", "`x`@host"]) expect(parseAddress(text)).toBeNull()
})

test("a route lists every server once, nearest first", () => {
  const server = (id: string, ...jumps: string[]) => ({
    id,
    name: id.toUpperCase(),
    target: { type: "ssh", jumps: jumps.map((jump) => ({ type: "profile", id: jump })) },
  })
  const settings = { profiles: [server("a"), server("b", "a"), server("c", "a", "b"), server("x", "y"), server("y", "x")] }
  expect(routeOf(settings as unknown as Settings, "c")).toEqual(["A", "B"])
  expect(routeOf(settings as unknown as Settings, "x")).toEqual(["X", "Y"])
})

test("a typed jump host joins the others, or takes the place of the one it changes", () => {
  const jump = (host: string, ...identityFiles: string[]): Jump => ({ type: "address", user: "", host, port: null, identityFiles })
  const jumps = [jump("a"), jump("b")]
  expect(withTypedJump(jumps, { address: " ", keys: "", place: null })).toBe(jumps)
  expect(withTypedJump(jumps, { address: "c", keys: "~/k, ~/l", place: null })).toEqual([...jumps, jump("c", "~/k", "~/l")])
  expect(withTypedJump(jumps, { address: "c", keys: "", place: 0 })).toEqual([jump("c"), jump("b")])
  expect(withTypedJump(jumps, { address: "a b", keys: "", place: null })).toBeNull()
  expect(withTypedJump(jumps, { address: "", keys: "~/k", place: null })).toBeNull()
})

test("a copy counts on from the name it was made of", () => {
  expect(copyName("web", ["web"])).toBe("web 2")
  expect(copyName("web 2", ["web", "web 2"])).toBe("web 3")
  expect(copyName("サーバー👩‍💻", ["サーバー👩‍💻"])).toBe("サーバー👩‍💻 2")
  expect(copyName("x".repeat(180), [])).toBe(`${"x".repeat(180)} 2`)
})
