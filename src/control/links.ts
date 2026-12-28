/** The names a machine has for itself. */
const OWN = /^(?:(?:.+\.)?localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])$/
/** Not every browser opens these, or this computer may have no such address. */
const UNSURE = ["0.0.0.0", "[::]", "[::1]"]

/** The port of a web link that leads to the very machine it is on, and null for any other link. */
export function ownPort(link: string): number | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol) || !OWN.test(url.hostname)) return null
  return Number(url.port || (url.protocol === "https:" ? 443 : 80)) || null
}

/** The same page at another port of this computer. */
export function atPort(link: string, port: number): string {
  const url = new URL(link)
  if (UNSURE.includes(url.hostname)) url.hostname = "localhost"
  url.port = String(port)
  return url.href
}
