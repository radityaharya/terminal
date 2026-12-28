import type { Control } from "@/control/control"
import type { Jump, Profile } from "@/ipc/bindings"

export function groupProfiles(profiles: Profile[]): [string, Profile[]][] {
  const groups = new Map<string, Profile[]>()
  for (const profile of profiles) {
    const name = profile.group || "Profiles"
    const members = groups.get(name)
    if (members) members.push(profile)
    else groups.set(name, [profile])
  }
  return [...groups]
}

/** The name for a copy: “web”, “web 2”, “web 3”. */
export function copyName(name: string, taken: string[]): string {
  const stem = name.replace(/ \d+$/, "")
  for (let count = 2; ; count++) if (!taken.includes(`${stem} ${count}`)) return `${stem} ${count}`
}

export function describeTarget({ target }: Profile): string {
  if (target.type === "local") return [target.program || "Login shell", ...target.args].join(" ")
  return formatAddress(target)
}

type Address = { user: string; host: string; port: number | null }

export function formatAddress({ user, host, port }: Address): string {
  const name = port && host.includes(":") ? `[${host}]` : host
  return `${user && `${user}@`}${name}${port ? `:${port}` : ""}`
}

/** One word that ssh can't take for an option, without what a shell would act on. Rust checks what arrives the same way. */
export const isAddress = (text: string) => !/^-|[\s\p{Cc}'"`$;&<>|(){}]/u.test(text)

/** Reads `user@host:port`, where only the host is needed. IPv6 with a port needs brackets. */
export function parseAddress(text: string): Extract<Jump, { type: "address" }> | null {
  const match = /^(?:([^\s@]+)@)?(?:\[([^\s\]]+)\]|([^\s:@[\]]+)|([^\s@[\]]*:[^\s@[\]]*:[^\s@[\]]*))(?::(\d{1,5}))?$/.exec(text.trim())
  if (!match) return null
  const port = match[5] ? Number(match[5]) : null
  if (port !== null && (port < 1 || port > 65535)) return null
  const [user, host] = [match[1] ?? "", match[2] ?? match[3] ?? match[4]]
  return isAddress(user) && isAddress(host) ? { type: "address", user, host, port, identityFiles: [] } : null
}

type Server = { user: string; host: string; port: number | null; identityFiles: string[]; jumps: Jump[] }

/** Reads `ssh -p 2222 -i key -J gate me@host` or an address alone. Null when it can't be read, or the first option that a profile has no field for. */
export function parseServer(text: string): Server | { unknown: string } | null {
  const [first, ...rest] = text.trim().split(/\s+/)
  const words = first === "ssh" && rest.length > 0 ? rest : [first, ...rest]
  const server: Server = { user: "", host: "", port: null, identityFiles: [], jumps: [] }
  while (words.length > 0) {
    const word = words.shift() ?? ""
    if (!word.startsWith("-")) {
      const address = parseAddress(word)
      if (!address || server.host) return null
      server.host = address.host
      server.user = address.user || server.user
      server.port ??= address.port
      continue
    }
    if (!/^-[pliJ]/.test(word)) return { unknown: word.slice(0, 2) }
    const value = word.slice(2) || words.shift()
    if (!value || /["'\\]/.test(value)) return null
    if (word[1] === "p") {
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) return null
      server.port = Number(value)
    } else if (word[1] === "l" && isAddress(value)) server.user ||= value
    else if (word[1] === "i") server.identityFiles.push(value)
    else if (word[1] === "J") {
      for (const part of value.split(",")) {
        const jump = parseAddress(part)
        if (!jump) return null
        server.jumps.push(jump)
      }
    } else return null
  }
  return server.host ? server : null
}

/** The name a server gets from what is typed as its host. Empty while that can't be used. */
export function nameFromHost(text: string): string {
  const server = parseServer(text)
  if (server) return "host" in server ? server.host : ""
  return isAddress(text.trim()) ? text.trim() : ""
}

export const listed = (text: string) => text.split(",").map((part) => part.trim()).filter(Boolean)

/** A jump host as it is typed. `place` is that of the one being changed, or null for another one. */
export type TypedJump = { address: string; keys: string; place: number | null }

/** The jump hosts with the typed one among them, or null when it has no usable address. */
export function withTypedJump(jumps: Jump[], { address, keys, place }: TypedJump): Jump[] | null {
  if (!address.trim() && !keys.trim()) return jumps
  const read = parseAddress(address)
  if (!read) return null
  const jump = { ...read, identityFiles: listed(keys) }
  return place === null ? [...jumps, jump] : jumps.with(place, jump)
}

const count = (amount: number, one: string, many = `${one}s`) => `${amount} ${amount === 1 ? one : many}`

export async function importFromTabby(control: Control): Promise<string[]> {
  const imported = await control.importTabby()
  if (!imported.ok) {
    control.report(imported)
    return []
  }
  const { added, updated, unchanged, shortcuts, skipped } = imported.value
  const parts = [added > 0 && `${added} added`, updated > 0 && `${updated} updated`, unchanged > 0 && `${unchanged} unchanged`]
  const all = added + updated + unchanged
  const detail = all > added ? ` (${parts.filter(Boolean).join(", ")})` : ""
  control.notify(`${count(all, "profile")}${detail} and ${count(shortcuts, "shortcut")} imported from Tabby.`)
  return skipped
}
