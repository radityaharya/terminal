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
