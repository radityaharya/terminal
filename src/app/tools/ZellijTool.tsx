import { Ellipsis, LoaderCircle } from "lucide-react"
import { type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useStore } from "zustand"
import { Button } from "@/components/ui/button"
import type { ZellijSession } from "@/ipc/bindings"
import { busyWith, type Group, nameProblem, onMachine, shownName, useOf } from "@/control/zellij"
import { isComposing } from "../composing"
import { useControl } from "../context"
import { type MenuItem, type MenuPoint, PointMenu } from "../PointMenu"
import { ToolHeader } from "./ToolRail"

type Menu = MenuPoint & { align: "start" | "end"; items: MenuItem[] }

const count = (number: number) => `${number} ${number === 1 ? "session" : "sessions"}`

/** Zellij's sessions on every machine that has it, whatever pane is in use. */
export default function ZellijTool() {
  const control = useControl()
  const groups = useStore(control.zellij.store, (state) => state.groups)
  const [menu, setMenu] = useState<Menu | null>(null)
  const list = useRef<HTMLDivElement>(null)
  /** The place of the row that had the keyboard, so that the next one gets it when that row leaves. */
  const place = useRef<number | null>(null)

  useEffect(() => {
    const stop = control.zellij.watch()
    const look = () => control.zellij.lookAll()
    window.addEventListener("focus", look)
    return () => {
      window.removeEventListener("focus", look)
      stop()
    }
  }, [control])

  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])]
  useLayoutEffect(() => {
    if (place.current === null || document.activeElement !== document.body) return
    const left = rows()
    left[Math.min(place.current, left.length - 1)]?.focus({ preventScroll: true })
  })

  const shown = groups.filter((group) => !group.missing && (group.state || group.problem || group.reading))
  const sessions = shown.reduce((sum, group) => sum + (group.state?.sessions.length ?? 0), 0)
  const reading = shown.some((group) => group.reading && !group.state)

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    if (event.key === "Escape") return control.showTerminal()
    const all = rows()
    const at = all.indexOf(event.target as HTMLElement)
    if (at < 0) return
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / all[at].offsetHeight) - 1)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1, PageDown: at + page, PageUp: at - page }[event.key]
    if (to === undefined) return
    event.preventDefault()
    all[Math.max(0, Math.min(all.length - 1, to))].focus()
  }

  return (
    // Keys pressed in a menu or a dialog bubble up to here too, but not as its own.
    <div className="contents" onKeyDown={(event) => event.currentTarget.contains(event.target as Node) && onKeyDown(event)}>
      <ToolHeader title="Zellij" detail={reading ? "Reading" : count(sessions)} />
      <div
        ref={list}
        onFocus={(event) => {
          const at = rows().indexOf(event.target as HTMLElement)
          place.current = at < 0 ? null : at
        }}
        onBlur={(event) => event.relatedTarget && !list.current?.contains(event.relatedTarget) && (place.current = null)}
        className="soft-edges corner-scrollbar min-h-0 flex-1 overflow-y-scroll pb-2"
      >
        {shown.map((group) => (
          <Machine key={group.key} group={group} showMenu={setMenu} />
        ))}
      </div>
      <PointMenu point={menu} align={menu?.align} onClose={() => setMenu(null)} items={menu?.items ?? []} />
    </div>
  )
}

function Note({ text, spinning = false, action, run }: { text: string; spinning?: boolean; action?: string; run?(): void }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-2 py-1 pr-2 pl-4 text-caption text-muted-foreground">
      {spinning && <LoaderCircle className="size-3.5 shrink-0 animate-spin" />}
      <span className="min-w-0 flex-1 basis-32 py-1 wrap-anywhere">{text}</span>
      {action && (
        <Button variant="ghost" size="row" onClick={run} className="ml-auto">
          {action}
        </Button>
      )}
    </div>
  )
}

function Machine({ group, showMenu }: { group: Group; showMenu(menu: Menu): void }) {
  const control = useControl()
  const { key, name, state, lost, problem } = group
  /** A new login for this server, in the pane that lost it if that is still open. */
  const reconnect = () => {
    const pane = Object.values(control.store.getState().panes).find((pane) => pane.profile === group.profile && pane.state === "ended")
    if (!pane) return void control.report(control.openTab({ profile: group.profile }))
    control.focusPane(pane.id)
    void control.restartPane(pane.id)
  }
  const running = state?.sessions.filter((session) => !session.ended) ?? []
  const ended = state?.sessions.filter((session) => session.ended) ?? []
  const row = (session: ZellijSession) => <Session key={session.name} group={group} session={session} showMenu={showMenu} />
  return (
    <section aria-label={name}>
      <h3 dir="auto" title={name} className="truncate px-4 pt-3 pb-1 text-left text-caption text-muted-foreground">
        {name}
      </h3>
      {!state ? (
        problem ? (
          <Note text={problem} action="Try now" run={() => void control.zellij.look(key)} />
        ) : (
          <Note text={`Reading ${group.machine === null ? "this computer" : name}`} spinning />
        )
      ) : state.tooOld ? (
        <Note text={`Zellij ${state.version} ${onMachine(group)} is too old to manage here. 0.39 or newer works.`} />
      ) : (
        <>
          {running.map(row)}
          {ended.length > 0 && <h4 className="px-4 pt-2 pb-1 text-caption text-muted-foreground">Ended, can be brought back</h4>}
          {ended.map(row)}
          {state.sessions.length === 0 && <Note text="No sessions yet." />}
        </>
      )}
      {lost ? (
        <Note text={`${name} isn’t connected.`} action={group.profile ? "Reconnect" : undefined} run={reconnect} />
      ) : (
        state && problem && <Note text={problem} action="Try now" run={() => void control.zellij.look(key)} />
      )}
    </section>
  )
}

const statusOf = ({ ended, clients }: ZellijSession) => (ended ? "Ended" : clients ? "Attached" : "Running")

function Session({ group, session, showMenu }: { group: Group; session: ZellijSession; showMenu(menu: Menu): void }) {
  const control = useControl()
  const busy = useStore(control.zellij.store, (state) => state.busy.includes(busyWith(group.key, session.name)))
  const [renaming, setRenaming] = useState(false)
  const main = useRef<HTMLButtonElement>(null)
  const { name, ended } = session
  const use = useOf(name)
  const off = busy || group.lost
  const shown = shownName(name)

  const remove = () => void (ended ? control.zellij.delete(group.key, name) : control.zellij.end(group.key, name)).then((result) => control.report(result))
  const items: MenuItem[] = [
    // An ended session can't be renamed.
    ...(ended ? [] : [{ label: "Rename", disabled: use === "none", run: () => setRenaming(true) }, "divider" as const]),
    { label: ended ? "Delete…" : "End session…", disabled: use !== "all", destructive: true, run: remove },
  ]
  const onMore = ({ currentTarget }: MouseEvent) => {
    const { right, bottom } = currentTarget.getBoundingClientRect()
    showMenu({ x: right, y: bottom + 4, align: "end", items })
  }
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    if (off) return
    // The Menu key has no place of its own.
    const at = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: event.currentTarget.getBoundingClientRect().left + 16, y: event.currentTarget.getBoundingClientRect().bottom }
    showMenu({ ...at, align: "start", items })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (off || event.repeat) return
    if (event.key === "F2" && !ended && use !== "none") setRenaming(true)
    else if (event.key === "Delete" && use === "all") remove()
    else return
    event.preventDefault()
  }

  if (renaming)
    return (
      <Rename
        group={group}
        name={name}
        onDone={(back) => {
          setRenaming(false)
          // The row is there again only after this has been drawn.
          if (back) requestAnimationFrame(() => main.current?.focus())
        }}
      />
    )
  return (
    <div onContextMenu={onContextMenu} className="flex h-12 items-center gap-1 pr-2 hover:bg-hover">
      <button ref={main} type="button" data-row onKeyDown={onKeyDown} className="flex h-full min-w-0 flex-1 flex-col justify-center rounded-xs pl-4 text-left">
        <span dir="auto" title={shown} className="w-full truncate text-left text-ui">
          {shown}
        </span>
        <span className="w-full truncate text-caption text-muted-foreground">{use === "all" ? statusOf(session) : use === "rename" && !ended ? "Rename it to attach" : "Its name can’t be used here"}</span>
      </button>
      <Button
        variant="ghost"
        size="icon"
        disabled={off}
        focusableWhenDisabled
        aria-label={busy ? `Working on ${shown}` : `More for ${shown}`}
        title="More"
        onClick={onMore}
        className={busy ? "data-disabled:opacity-100" : undefined}
      >
        {busy ? <LoaderCircle className="animate-spin" /> : <Ellipsis />}
      </Button>
    </div>
  )
}

/** Enter saves and Escape leaves. A name that can't be used says why and stays in the field. */
function Rename({ group, name, onDone }: { group: Group; name: string; onDone(back: boolean): void }) {
  const control = useControl()
  const [typed, setTyped] = useState(() => shownName(name))
  const [asked, setAsked] = useState(false)
  const finished = useRef(false)
  const taken = group.state?.sessions.map((session) => session.name).filter((other) => other !== name) ?? []
  const problem = typed === name ? null : nameProblem(typed, taken, onMachine(group))
  const finish = (save: boolean, back: boolean) => {
    if (finished.current) return
    if (save && problem) {
      // A click elsewhere gives up, and Enter says why it can't be done.
      if (back) return setAsked(true)
      save = false
    }
    finished.current = true
    if (save && typed !== name) void control.zellij.rename(group.key, name, typed).then((result) => control.report(result))
    onDone(back)
  }
  return (
    <div className="py-1.5 pr-2 pl-2">
      <input
        // The user asked to rename, so typing should go here at once.
        autoFocus
        aria-label="Session name"
        aria-invalid={asked && problem !== null}
        data-unsaved
        dir="auto"
        spellCheck={false}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={() => finish(true, false)}
        onKeyDown={(event) => {
          if (isComposing(event.nativeEvent)) return
          if (event.key === "Enter") finish(true, true)
          else if (event.key === "Escape") finish(false, true)
          else return
          event.preventDefault()
        }}
        className="h-9 w-full rounded-lg border border-input bg-card px-2 text-ui outline-none select-text focus:border-ring focus:ring-3 focus:ring-brand-halo"
      />
      {asked && problem && (
        <p role="alert" className="px-2 pt-1 text-caption wrap-anywhere text-destructive-text">
          {problem}
        </p>
      )}
    </div>
  )
}
