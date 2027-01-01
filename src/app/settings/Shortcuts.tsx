import { Plus, RotateCcw, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Kbd, readable } from "@/components/ui/kbd"
import { ACTION_IDS, ACTIONS, type Action, type ActionId, keysOf } from "@/control/actions"
import { conflictsWith, isSequence, shortcutOf, withTwoStepKeys } from "@/control/shortcuts"
import type { Settings } from "@/ipc/bindings"
import { isComposing } from "../composing"
import { useApp, useControl } from "../context"
import { filterItems } from "../filter"
import { cn } from "@/lib/utils"
import { GroupHeading, rowClass, Toolbar } from "./SettingsView"
import { countAdded, withoutChange } from "./undo"

const MAX_PRESSES = 4

/** A first key must not be one that types, or typing would stop working. */
const canStart = (keys: string) => /^(?:.*(?:Ctrl|Alt|Meta)\+.+|(?:Shift\+)?(?:F\d+|Insert|Home|End|PageUp|PageDown))$/.test(keys)

/** The last change here: where it was made, and the shortcuts on both sides of it. */
type Change = { place: ActionId | "first"; before: Settings["shortcuts"]; after: Settings["shortcuts"] }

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

  /** Whoever starts to type elsewhere keeps the keyboard there. */
  const leave = () => {
    setRecorded(null)
    setRecording(null)
  }

  const [last, setLast] = useState<Change | null>(null)
  const undone = last && withoutChange(settings.shortcuts, last.before, last.after)
  const view = useRef<HTMLDivElement>(null)

  const save = (place: Change["place"], shortcuts: Settings["shortcuts"]) => {
    setRecording(null)
    setLast({ place, before: settings.shortcuts, after: shortcuts })
    void control.changeSettings({ shortcuts }).then((result) => control.report(result))
  }
  /** The button that was pressed goes away, so the one that stays in its place gets the focus. */
  const focusAdd = (place: Change["place"]) => view.current?.querySelector<HTMLElement>(`[data-place="${place}"] [data-add]`)?.focus()
  const undo = () => {
    if (!last || !undone) return
    focusAdd(last.place)
    setLast(null)
    void control.changeSettings({ shortcuts: undone }).then((result) => control.report(result))
  }
  const zellij = useApp((state) => state.zellijFound)
  const undoLatest = useRef(undo)
  useEffect(() => {
    undoLatest.current = undo
  })
  useEffect(() => {
    // On the window, because focus may be nowhere. Fields, tools and questions keep the key.
    const onKeyDown = (event: KeyboardEvent) => {
      if (shortcutOf(event) !== "Ctrl+Z" || event.repeat || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest("input, textarea, [data-tool], [role=dialog], [role=alertdialog]")) return
      event.preventDefault()
      undoLatest.current()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])
  const undoButton = (
    <Button variant="outline" size="row" aria-label="Undo the last shortcut change" title="Undo (Ctrl Z)" className="h-6 px-2" onClick={undo}>
      Undo
    </Button>
  )
  // Nothing of Zellij is shown where it isn't.
  const items = ACTION_IDS.filter((id) => id !== "toggleZellij" || zellij).map((id) => {
    // A row is still found by the keys it had before, to be undone there.
    const before = undone && last.place === id ? keysOf(id, { ...settings, shortcuts: last.before }) : []
    return { id, group: ACTIONS[id].group, label: ACTIONS[id].label, terms: [...keysOf(id, settings), ...before].join(" ") }
  })
  const shown = filterItems(items, query).map(({ id }) => id)

  const add = (id: ActionId, keys: string) => {
    const shortcuts = { ...settings.shortcuts }
    for (const conflict of conflictsWith(keys, id, settings))
      if (conflict.kind === "same") shortcuts[conflict.action] = keysOf(conflict.action, settings).filter((other) => other !== keys)
    shortcuts[id] = [...new Set([...keysOf(id, settings), keys])]
    save(id, shortcuts)
  }

  return (
    <div ref={view}>
      <Toolbar>
        <Input
          data-find
          value={query}
          aria-label="Find an action"
          placeholder="Find an action"
          data-unsaved={query === "" ? undefined : ""}
          onChange={(event) => {
            // Rows come back while typing, and none of them may take the keyboard.
            setRecorded(null)
            setQuery(event.target.value)
          }}
          onKeyDown={(event) => event.key === "Escape" && !isComposing(event.nativeEvent) && setQuery("")}
        />
      </Toolbar>
      <div data-two-step data-place="first" className={cn(rowClass, "flex-wrap justify-between gap-x-5 gap-y-2")}>
        <div className="min-w-0 flex-1 basis-60">
          <p className="text-ui">Two-step shortcuts</p>
          <p className="text-caption text-muted-foreground">Pick a first key, and common actions get a second one. You can change each below.</p>
        </div>
        {recording === "first" ? (
          <Recorder presses={1} onCancel={() => setRecording(null)} onLeave={leave} onSave={(keys) => save("first", withTwoStepKeys(keys, settings))} />
        ) : (
          <div className="flex items-center gap-2">
            {/* Kept free, so the text beside it never wraps anew. */}
            <span className="flex w-16 justify-end">{undone && last.place === "first" && undoButton}</span>
            <Button data-add variant="outline" autoFocus={recorded === "first"} onClick={() => record("first")}>
              Pick a first key
            </Button>
          </div>
        )}
      </div>
      {shown.map((id, index) => (
        <div key={id}>
          {ACTIONS[id].group !== (shown[index - 1] && ACTIONS[shown[index - 1]].group) && (
            <GroupHeading>{(ACTIONS[id] as Action).group}</GroupHeading>
          )}
          <div data-place={id} className="flex min-h-9 flex-wrap items-center gap-2 border-b py-1">
            <span className="w-[45%] text-ui">{ACTIONS[id].label}</span>
            <span className="flex min-w-0 flex-1 flex-wrap items-center">
            {keysOf(id, settings).map((keys, index) => (
              <span key={keys} className="flex items-center">
                {index > 0 && <span className="mr-mini text-caption text-muted-foreground">or</span>}
                {/* The button always has its room, so pointing here moves nothing. */}
                <span className="group/keys flex items-center">
                  <Kbd keys={keys} className="transition-colors group-hover/keys:text-foreground group-has-focus-visible/keys:text-foreground" />
                  <Button
                    variant="ghost"
                    size="mini"
                    aria-label={`Remove ${keys} from ${ACTIONS[id].label}`}
                    title={`Remove ${keys.replaceAll("+", " ")}`}
                    className="opacity-0 group-hover/keys:opacity-100 focus-visible:opacity-100"
                    onClick={() => {
                      focusAdd(id)
                      save(id, { ...settings.shortcuts, [id]: keysOf(id, settings).filter((other) => other !== keys) })
                    }}
                  >
                    <X />
                  </Button>
                </span>
              </span>
            ))}
            </span>
            {/* As wide with either button and with none, so the keys keep their room. */}
            <span className="flex w-16 shrink-0 justify-end">
            {undone && last.place === id ? (
              undoButton
            ) : settings.shortcuts[id] && (
              <Button
                variant="ghost"
                size="mini"
                aria-label={`Reset ${ACTIONS[id].label}`}
                title="Back to the default"
                onClick={() => {
                  focusAdd(id)
                  const { [id]: _, ...shortcuts } = settings.shortcuts
                  save(id, shortcuts)
                }}
              >
                <RotateCcw />
              </Button>
            )}
            </span>
            {recording === id ? (
              <Recorder action={id} presses={MAX_PRESSES} onCancel={() => setRecording(null)} onLeave={leave} onSave={(keys) => add(id, keys)} />
            ) : (
              <Button data-add variant="ghost" size="mini" autoFocus={recorded === id} aria-label={`Add a shortcut to ${ACTIONS[id].label}`} title="Add a shortcut" onClick={() => record(id)}>
                <Plus />
              </Button>
            )}
          </div>
        </div>
      ))}
      {shown.length === 0 && <p className="py-5 text-center text-ui wrap-anywhere text-muted-foreground">No action matches “{query}”.</p>}
    </div>
  )
}

type RecorderProps = { action?: ActionId; presses: number; onSave(keys: string): void; onCancel(): void; /** Something else that is typed in took the focus. */ onLeave(): void }

/** Listens for the keys of a new shortcut. */
function Recorder({ action, presses: limit, onSave, onCancel, onLeave }: RecorderProps) {
  const { store } = useControl()
  const settings = useApp((state) => state.settings)
  const [presses, setPresses] = useState<string[]>([])
  const [refused, setRefused] = useState(false)
  const keys = presses.join(" ")
  const view = useRef<HTMLDivElement>(null)

  useEffect(() => {
    view.current?.scrollIntoView({ block: "nearest" })
  }, [])
  useEffect(() => {
    store.setState({ recording: true })
    return () => store.setState({ recording: false })
  }, [store])

  useEffect(() => {
    const onFocus = ({ target }: FocusEvent) => target instanceof Element && target.matches("input, textarea") && onLeave()
    window.addEventListener("focusin", onFocus)
    return () => window.removeEventListener("focusin", onFocus)
  }, [onLeave])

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
  if (!action) {
    const added = countAdded(keys, settings)
    return `${added === 0 ? "All its shortcuts are there already." : `Adds ${added === 1 ? "one shortcut" : `${added} shortcuts`}.`} Press ${readable(keys)} twice to send it to a program.`
  }
  const conflicts = conflictsWith(keys, action, settings)
  const same = conflicts.find((conflict) => conflict.kind === "same")
  if (same) return `This takes it from “${ACTIONS[same.action].label}”.`
  if (conflicts.length > 0) {
    const waiting = isSequence(keys) ? ACTIONS[conflicts[0].action].label : ACTIONS[action].label
    return `“${waiting}” will wait two seconds, in case more keys follow.`
  }
  return "Enter saves, Escape cancels."
}
