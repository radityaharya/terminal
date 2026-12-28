import { expect, test } from "bun:test"
import { UrlRegexProvider } from "../../vendor/ghostty-web/lib/providers/url-regex-provider"
import { atPort, ownPort } from "./links"

test("only web links to the machine itself have a port to open", () => {
  const ports = {
    "http://localhost:5173": 5173,
    "http://LOCALHOST:3000/a": 3000,
    "http://app.localhost:8080/": 8080,
    "https://127.0.0.1:8443": 8443,
    "http://0.0.0.0:8000/": 8000,
    "http://[::1]:4000": 4000,
    "http://[::]:8000/": 8000,
    "http://localhost": 80,
    "https://localhost/": 443,
  }
  for (const [link, port] of Object.entries(ports)) expect([link, ownPort(link)]).toEqual([link, port])
  const others = ["http://example.com:5173", "http://localhost.example.com", "http://notlocalhost:80", "http://localhost@example.com/", "http://192.168.1.5:80", "ftp://localhost:21", "ssh://localhost", "mailto:me@localhost", "http://localhost:0", "http://localhost:99999", "localhost"]
  for (const link of others) expect([link, ownPort(link)]).toEqual([link, null])
})

test("only the port and an address that may not open change", () => {
  expect(atPort("http://localhost:5173/a/b?c=d&e#f", 5173)).toBe("http://localhost:5173/a/b?c=d&e#f")
  expect(atPort("https://localhost/a?b=http://localhost:1#c", 40123)).toBe("https://localhost:40123/a?b=http://localhost:1#c")
  expect(atPort("http://app.localhost:80/", 40123)).toBe("http://app.localhost:40123/")
  expect(atPort("http://127.0.0.1:8000/", 8000)).toBe("http://127.0.0.1:8000/")
  for (const host of ["0.0.0.0", "[::]", "[::1]"]) expect(atPort(`http://${host}:8000/x`, 8000)).toBe("http://localhost:8000/x")
})

function linksIn(text: string, localAddresses: boolean) {
  const cells = [...text].map((char) => ({ getCodepoint: () => char.codePointAt(0)! }))
  const line = { length: cells.length, getCell: (x: number) => cells[x] }
  const options = { localAddresses: () => localAddresses }
  const found: { text: string; at: string }[] = []
  new UrlRegexProvider({ buffer: { active: { getLine: (y) => (y === 0 ? line : undefined) } }, options }).provideLinks(0, (links) => {
    for (const { text: url, range } of links ?? []) found.push({ text: url, at: text.slice(range.start.x, range.end.x + 1) })
  })
  return found
}

test("an address without http:// is a link only where it is asked for", () => {
  const found = {
    "Listening on localhost:3000.": "localhost:3000",
    "addr=0.0.0.0:8000": "0.0.0.0:8000",
    "(127.0.0.1:80/a?b=c)": "127.0.0.1:80/a?b=c",
    "on [::]:8000": "[::]:8000",
    "0.0.0.0:8080->80/tcp": "0.0.0.0:8080",
    "app.localhost:3000/": "app.localhost:3000/",
  }
  for (const [text, at] of Object.entries(found)) {
    expect(linksIn(text, true)).toEqual([{ text: `http://${at}`, at }])
    expect(linksIn(text, false)).toEqual([])
  }
  for (const text of ["postgres://localhost:5432", "me@localhost:22", "mylocalhost:80", "10.127.0.0.1:80", "localhost:99999", "localhost:123456", "0.0.0.0:80:80", "localhost: 80", "localhost"]) expect([text, linksIn(text, true)]).toEqual([text, []])
  const url = "http://example.com/?to=localhost:3000"
  for (const on of [true, false]) expect(linksIn(`see ${url}`, on)).toEqual([{ text: url, at: url }])
})
