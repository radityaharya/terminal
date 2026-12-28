import { useEffect, useRef, useState } from "react"
import type { Result } from "@/control/result"
import type { Service, ServiceState } from "@/ipc/bindings"
import { later, waitAfter } from "../retry"

/** What is wrong comes first. */
const ORDER: ServiceState[] = ["failed", "starting", "running", "finished", "stopped"]
export const WORDS: Record<ServiceState, string> = { failed: "Failed", starting: "Starting", running: "Running", finished: "Finished", stopped: "Stopped" }

export const serviceKey = ({ name, user }: Pick<Service, "name" | "user">) => `${user ? "user" : "system"} ${name}`
/** Without what all of them end in. */
export const shortName = (name: string) => name.replace(/\.service$/, "")

/** The matching ones, failed first, then by name. With `keep` those already there hold their places. */
export function arrangeServices(services: Service[], query: string, keep: string[] | null): Service[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = services
    .filter(({ name, description }) => words.every((word) => name.toLowerCase().includes(word) || description.toLowerCase().includes(word)))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name) || Number(a.user) - Number(b.user))
  if (!keep) return shown
  const places = new Map(keep.map((key, index) => [key, index]))
  const place = (service: Service) => places.get(serviceKey(service)) ?? places.size
  return shown.sort((a, b) => place(a) - place(b))
}

const LABELS: Record<string, string> = {
  Description: "About",
  SubState: "State",
  UnitFileState: "At start",
  StateChangeTimestamp: "Since",
  MainPID: "Process",
  MemoryCurrent: "Memory",
  NRestarts: "Restarted",
  Result: "Ended with",
  FragmentPath: "File",
}

/** What systemd says in words of the screen. What says nothing is left out. */
export function detailRows(details: { name: string; value: string }[], size: (bytes: number) => string): { label: string; value: string }[] {
  const of = new Map(details.map(({ name, value }) => [name, value]))
  return Object.entries(LABELS).flatMap(([name, label]) => {
    let value = of.get(name) ?? ""
    if (name === "MainPID" && value === "0") value = ""
    if (name === "NRestarts") value = value === "0" || !value ? "" : value === "1" ? "Once" : `${value} times`
    if (name === "Result" && value === "success") value = ""
    // The largest number there is stands for none.
    if (name === "MemoryCurrent") value = /^\d+$/.test(value) && Number(value) < 2 ** 60 ? size(Number(value)) : ""
    return value ? [{ label, value }] : []
  })
}

/** Lines of a log that are kept on screen. */
const KEPT = 500
export const LEFT_OUT = "Some lines were left out here."

/** `left` is the place of a line that stands for lines that were left out. */
export type Log = { lines: { text: string; left?: boolean }[]; cursor: string | null; denied: boolean }

/** What was there with what is new below it. */
export function joinLog(last: Log | null, { log, cursor, cut, denied }: { log: string[]; cursor: string | null; cut: boolean; denied: boolean }): Log {
  // Without a cursor the whole log was asked for again, and takes the place of the last one.
  const before = last?.cursor ? last : null
  const added = [...(cut ? [{ text: LEFT_OUT, left: true }] : []), ...log.map((text) => ({ text }))]
  return { lines: [...(before?.lines ?? []), ...added].slice(-KEPT), cursor: cursor ?? before?.cursor ?? null, denied: before ? before.denied : denied }
}

/** Asks now and then while wanted, never twice at a time, and less often after a failure. The last answer stays. */
export function usePoll<T>(ask: () => Promise<Result<T>>, every: number, wanted: boolean, about: string) {
  const [answer, setAnswer] = useState<{ about: string; value: T } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const asking = useRef(ask)
  asking.current = ask
  useEffect(() => {
    if (!wanted) return setProblem(null)
    let on = true
    let failures = 0
    let callOff = () => {}
    const look = async () => {
      const result = await asking.current()
      if (!on) return
      setProblem(result.ok ? null : result.error.message)
      if (result.ok) {
        failures = 0
        setAnswer({ about, value: result.value })
        callOff = later(look, every)
      } else callOff = later(look, waitAfter(++failures))
    }
    void look()
    return () => {
      on = false
      callOff()
    }
  }, [every, wanted, about, attempt])
  return { value: answer?.about === about ? answer.value : undefined, problem, retry: () => setAttempt(attempt + 1) }
}
