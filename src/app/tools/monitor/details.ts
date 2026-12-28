import { useEffect, useRef, useState } from "react"
import type { Machine } from "@/control/store"
import type { Process, ProcessDetail } from "@/ipc/bindings"
import { useControl } from "../../context"

/** A process that has started another program is another one here. */
const keyOf = ({ pid, started, name }: Process) => `${pid} ${started} ${name}`

/** User and command of the processes in view, each asked for once. With `forget` nothing of them is kept. */
export function useDetails(machine: Machine, inView: Process[], ask: boolean, forget: boolean) {
  const control = useControl()
  const known = useRef(new Map<string, ProcessDetail | null>())
  const asking = useRef(false)
  const [, setRead] = useState(0)
  useEffect(() => {
    if (forget) known.current.clear()
    if (!ask || asking.current) return
    const missing = inView.filter((process) => !known.current.has(keyOf(process)))
    if (missing.length === 0) return
    asking.current = true
    void control.processDetails(machine, missing.map(({ pid, started }) => ({ pid, started }))).then((result) => {
      asking.current = false
      // A failure is asked again with a later reading.
      if (!result.ok) return
      for (const process of missing) known.current.set(keyOf(process), result.value.find(({ pid, started }) => pid === process.pid && started === process.started) ?? null)
      setRead((read) => read + 1)
    })
  })
  return (process: Process) => known.current.get(keyOf(process)) ?? undefined
}
