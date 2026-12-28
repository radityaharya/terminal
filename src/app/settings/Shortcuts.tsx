import { Plus, RotateCcw, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { ACTION_IDS, ACTIONS, type Action, type ActionId, keysOf } from "@/control/actions"
import { conflictsWith, isSequence, shortcutOf, withTwoStepKeys } from "@/control/shortcuts"
import type { Settings } from "@/ipc/bindings"
import { useApp, useControl } from "../context"
import { cn } from "@/lib/utils"
import { GroupHeading, rowClass, Toolbar } from "./SettingsView"

const MAX_PRESSES = 4

/** A first key must not be one that types, or typing would stop working. */
const canStart = (keys: string) => /^(?:.*(?:Ctrl|Alt|Meta)\+.+|(?:Shift\+)?(?:F\d+|Insert|Home|End|PageUp|PageDown))$/.test(keys)

export function Shortcuts() {
  const control = useControl()
  const settings = useApp((state) => state.settings)
  const [query, setQuery] = useState("")
  const [recording, setRecording] = useState<ActionId | "first" | null>(null)
  /** Gets the focus back after its recorder closes. */
  const [recorded, setRecorded] = useState<ActionId | "first" | null>(null)
  const record = (id: ActionId | "first") => {
    setRecorded(id)
    setRecording(id)
  }

  const save = (shortcuts: Settings["shortcuts"]) => {
    setRecording(null)
    void control.changeSettings({ shortcuts }).then((result) => control.report(result))
  }
  /** The button that was pressed goes away, so the one that stays in its row gets the focus. */
  const focusAdd = (pressed: HTMLElement) => pressed.closest("[data-action]")?.querySelector<HTMLElement>("[data-add]")?.focus()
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
      <Toolbar>
        <Input
          value={query}
          aria-label="Find an action"
          placeholder="Find an action"
          data-unsaved={query === "" ? undefined : ""}
          onChange={(event) => {
            // Rows come back while typing, and none of them may take the keyboard.
            setRecorded(null)
            setQuery(event.target.value)
          }}
          onKeyDown={(event) => event.key === "Escape" && setQuery("")}
        />
      </Toolbar>
      <div data-two-step className={cn(rowClass, "flex-wrap justify-between gap-x-5 gap-y-2")}>
        <div className="min-w-0 flex-1 basis-60">
          <p className="text-ui">Two-step shortcuts</p>
          <p className="text-caption text-muted-foreground">Pick a first key, and common actions get a second one. You can change each below.</p>
        </div>
        {recording === "first" ? (
          <Recorder presses={1} onCancel={() => setRecording(null)} onSave={(keys) => save(withTwoStepKeys(keys, settings))} />
        ) : (
          <Button variant="outline" autoFocus={recorded === "first"} onClick={() => record("first")}>
            Pick a first key
          </Button>
        )}
      </div>
      {shown.map((id, index) => (
        <div key={id}>
          {ACTIONS[id].group !== (shown[index - 1] && ACTIONS[shown[index - 1]].group) && (
            <GroupHeading>{(ACTIONS[id] as Action).group}</GroupHeading>
          )}
          <div data-action={id} className="flex min-h-9 flex-wrap items-center gap-2 border-b py-1">
            <span className="w-[45%] text-ui">{ACTIONS[id].label}</span>
            <span className="flex min-w-0 flex-1 flex-wrap items-center">
            {keysOf(id, settings).map((keys, index, all) => (
              <span key={keys} className="group/keys flex items-center">
                <Kbd keys={keys} />
                {/* The word and the button share one place, so pointing here moves nothing. */}
                <span className="mx-1 grid size-mini place-items-center">
                  {index < all.length - 1 && (
                    <span className="col-start-1 row-start-1 text-caption text-muted-foreground transition-opacity group-hover/keys:opacity-0 group-has-focus-visible/keys:opacity-0">or</span>
                  )}
                  <Button
                    variant="ghost"
                    size="mini"
                    aria-label={`Remove ${keys} from ${ACTIONS[id].label}`}
                    title={`Remove ${keys.replaceAll("+", " ")}`}
                    className="col-start-1 row-start-1 opacity-0 group-hover/keys:opacity-100 focus-visible:opacity-100"
                    onClick={(event) => {
                      focusAdd(event.currentTarget)
                      save({ ...settings.shortcuts, [id]: keysOf(id, settings).filter((other) => other !== keys) })
                    }}
                  >
                    <X />
                  </Button>
                </span>
              </span>
            ))}
            </span>
            {settings.shortcuts[id] && (
              <Button
                variant="ghost"
                size="mini"
                aria-label={`Reset ${ACTIONS[id].label}`}
                title="Back to the default"
                onClick={(event) => {
                  focusAdd(event.currentTarget)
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
              <Button data-add variant="ghost" size="mini" autoFocus={recorded === id} aria-label={`Add a shortcut to ${ACTIONS[id].label}`} title="Add a shortcut" onClick={() => record(id)}>
                <Plus />
              </Button>
            )}
          </div>
        </div>
      ))}
      {shown.length === 0 && <p className="py-5 text-center text-ui wrap-anywhere text-muted-foreground">No action matches “{query}”.</p>}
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
  const view = useRef<HTMLDivElement>(null)

  useEffect(() => view.current?.scrollIntoView({ block: "nearest" }), [])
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
      else if ((presses.length === 0 || limit === 1) && !canStart(key)) setRefused(true)
      else if (presses.length < limit || limit === 1) {
        setRefused(false)
        // With room for one press only, another one corrects it.
        setPresses(limit === 1 ? [key] : [...presses, key])
      }
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [presses, keys, limit, onSave, onCancel])

  return (
    <div ref={view} className="flex w-full scroll-my-2 flex-col items-end gap-1">
      <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
        <div role="status" className="flex h-9 items-center gap-2 rounded-lg border border-ring bg-card px-3 ring-3 ring-brand-halo">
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
      {/* As tall without a hint, so that the rows below stay where they are. */}
      <p className="min-h-4 text-right text-caption text-muted-foreground">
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
