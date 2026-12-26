import { Plus, RotateCcw, X } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { ACTION_IDS, ACTIONS, type Action, type ActionId, keysOf } from "@/control/actions"
import { conflictsWith, isSequence, shortcutOf, withTwoStepKeys } from "@/control/shortcuts"
import type { Settings } from "@/ipc/bindings"
import { useApp, useControl } from "../context"
import { Title } from "./SettingsView"

const MAX_PRESSES = 4

/** A first key must not be one that types, or typing would stop working. */
const canStart = (keys: string) => /^(?:.*(?:Ctrl|Alt|Meta)\+.+|(?:Shift\+)?(?:F\d+|Insert|Home|End|PageUp|PageDown))$/.test(keys)

export function Shortcuts() {
  const control = useControl()
  const settings = useApp((state) => state.settings)
  const [query, setQuery] = useState("")
  const [recording, setRecording] = useState<ActionId | "first" | null>(null)

  const save = (shortcuts: Settings["shortcuts"]) => {
    setRecording(null)
    void control.changeSettings({ shortcuts }).then((result) => control.report(result))
  }
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = ACTION_IDS.filter((id) => {
    const text = `${ACTIONS[id].label} ${keysOf(id, settings).join(" ")}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })

  const add = (id: ActionId, keys: string) => {
    const shortcuts = { ...settings.shortcuts }
    for (const conflict of conflictsWith(keys, id, settings))
      if (conflict.kind === "same") shortcuts[conflict.action] = keysOf(conflict.action, settings).filter((other) => other !== keys)
    shortcuts[id] = [...new Set([...keysOf(id, settings), keys])]
    save(shortcuts)
  }

  return (
    <>
      <Title action={<Input value={query} aria-label="Find an action" placeholder="Find an action" onChange={(event) => setQuery(event.target.value)} className="w-52" />}>
        Shortcuts
      </Title>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t py-2.5">
        <div className="min-w-0 flex-1 basis-60">
          <p className="text-ui">Two-step shortcuts</p>
          <p className="text-caption text-muted-foreground">Pick a first key, and common actions get a second one. You can change each below.</p>
        </div>
        {recording === "first" ? (
          <Recorder presses={1} onCancel={() => setRecording(null)} onSave={(keys) => save(withTwoStepKeys(keys, settings))} />
        ) : (
          <Button variant="outline" onClick={() => setRecording("first")}>
            Pick a first key
          </Button>
        )}
      </div>
      {shown.map((id, index) => (
        <div key={id}>
          {ACTIONS[id].group !== (shown[index - 1] && ACTIONS[shown[index - 1]].group) && (
            <h2 className="pt-5 pb-1.5 text-caption text-muted-foreground">{(ACTIONS[id] as Action).group}</h2>
          )}
          <div className="flex min-h-11 flex-wrap items-center justify-end gap-x-2 gap-y-1.5 border-t py-1.5">
            <span className="min-w-40 flex-1 text-ui">{ACTIONS[id].label}</span>
            {keysOf(id, settings).map((keys) => (
              <span key={keys} className="group flex items-center">
                <Kbd keys={keys} />
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Remove ${keys} from ${ACTIONS[id].label}`}
                  onClick={() => save({ ...settings.shortcuts, [id]: keysOf(id, settings).filter((other) => other !== keys) })}
                >
                  <X />
                </Button>
              </span>
            ))}
            {settings.shortcuts[id] && (
              <Button
                variant="ghost"
                size="small"
                aria-label={`Reset ${ACTIONS[id].label}`}
                title="Back to the default"
                onClick={() => {
                  const { [id]: _, ...shortcuts } = settings.shortcuts
                  save(shortcuts)
                }}
              >
                <RotateCcw />
              </Button>
            )}
            {recording === id ? (
              <Recorder action={id} presses={MAX_PRESSES} onCancel={() => setRecording(null)} onSave={(keys) => add(id, keys)} />
            ) : (
              <Button variant="ghost" size="small" aria-label={`Add a shortcut to ${ACTIONS[id].label}`} title="Add a shortcut" onClick={() => setRecording(id)}>
                <Plus />
              </Button>
            )}
          </div>
        </div>
      ))}
      {shown.length === 0 && <p className="py-6 text-center text-label text-muted-foreground">No action matches “{query}”.</p>}
    </>
  )
}

type RecorderProps = { action?: ActionId; presses: number; onSave(keys: string): void; onCancel(): void }

/** Listens for the keys of a new shortcut. */
function Recorder({ action, presses: limit, onSave, onCancel }: RecorderProps) {
  const { store } = useControl()
  const settings = useApp((state) => state.settings)
  const [presses, setPresses] = useState<string[]>([])
  const [refused, setRefused] = useState(false)
  const keys = presses.join(" ")

  useEffect(() => {
    store.setState({ recording: true })
    return () => store.setState({ recording: false })
  }, [store])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      const key = shortcutOf(event)
      if (!key || event.repeat) return
      if (key === "Escape") onCancel()
      else if (key === "Enter" && presses.length > 0) onSave(keys)
      else if (presses.length === 0 && !canStart(key)) setRefused(true)
      else if (presses.length < limit) {
        setRefused(false)
        setPresses([...presses, key])
      }
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [presses, keys, limit, onSave, onCancel])

  return (
    <div className="flex w-full flex-col items-end gap-1.5">
      <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
        <div role="status" className="flex h-8 items-center gap-2 rounded-sm border border-ring bg-card px-2.5 ring-3 ring-brand-halo">
          {keys && <Kbd keys={keys} />}
          {presses.length < limit && (
            <span className="text-caption text-muted-foreground">{keys ? "then another key, if you like" : "Press the keys"}</span>
          )}
        </div>
        <Button disabled={!keys} onClick={() => onSave(keys)}>
          Save
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="text-right text-caption text-muted-foreground">
        {refused ? "Start with Ctrl, Alt, Super or a function key, so that typing still works." : keys && <Effect keys={keys} action={action} settings={settings} />}
      </p>
    </div>
  )
}

function Effect({ keys, action, settings }: { keys: string; action?: ActionId; settings: Settings }) {
  if (!action) return `Programs get ${keys.replaceAll("+", " ")} only when you press it twice.`
  const conflicts = conflictsWith(keys, action, settings)
  const same = conflicts.find((conflict) => conflict.kind === "same")
  if (same) return `This takes it from “${ACTIONS[same.action].label}”.`
  if (conflicts.length > 0) {
    const waiting = isSequence(keys) ? ACTIONS[conflicts[0].action].label : ACTIONS[action].label
    return `“${waiting}” will wait two seconds, in case more keys follow.`
  }
  return "Enter saves, Escape cancels."
}
