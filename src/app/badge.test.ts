import { expect, test } from "bun:test"
import { accentOf, lettersOf } from "./badge"

test("a server's letters come from its name", () => {
  const made = ["web-01", "db-primary", "nas", "192.0.2.40", "x", "", "Łódź 7"].map(lettersOf)
  expect(made).toEqual(["w1", "dp", "na", "40", "x", "··", "ł7"])
})

test("servers of one family share a colour", () => {
  expect(accentOf("web-01")).toBe(accentOf("Web-02"))
  expect(new Set(["web", "db", "nas", "build", "proxy", "mail", "cache"].map(accentOf)).size).toBeGreaterThan(2)
})
