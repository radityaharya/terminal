import { expect, test } from "bun:test"
import { routeOf } from "@/control/store"
import type { Settings } from "@/ipc/bindings"
import { formatAddress, parseAddress } from "./profiles"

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
