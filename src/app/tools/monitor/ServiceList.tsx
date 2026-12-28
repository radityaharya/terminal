import { ArrowLeft, LoaderCircle } from "lucide-react"
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react"
import { visible } from "@/ai/diff"
import { Button } from "@/components/ui/button"
import type { Machine } from "@/control/store"
import type { Service } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useControl } from "../../context"
import { EmptyState } from "../../EmptyState"
import { sizeOf } from "../docker"
import { END } from "../DockerLogs"
import { Trouble } from "../OnMachine"
import { arrangeServices, detailRows, joinLog, type Log, serviceKey, shortName, usePoll, WORDS } from "./services"

/** A log that is open is read again this often. */
const AGAIN = 5000

type Props = {
  machine: Machine
  lost: boolean
  /** Not there until they have been read. */
  services: Service[] | undefined
  problem: string | null
  onRetry(): void
  query: string
  /** The one whose details and log are shown in place of the list. */
  open: Service | null
  onOpen(service: Service | null): void
  /** The monitor says below what is wrong, so it isn't said twice. */
  troubled: boolean
}

export function Services({ machine, lost, services, problem, onRetry, query, open, onOpen, troubled }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  const places = useRef<string[] | null>(null)
  // Rows hold still while they are used, so a click lands on what was aimed at.
  const shown = arrangeServices(services ?? [], query, pointed || focused ? places.current : null)
  places.current = shown.map(serviceKey)
  /** The row the keys are on, or were on when its service was opened. */
  const [cursor, setCursor] = useState<string | null>(null)
  const at = Math.max(0, cursor === null ? -1 : places.current.indexOf(cursor))
  /** Opened by the keyboard, which then goes along, there and back. */
  const keyed = useRef(false)

  useLayoutEffect(() => {
    if (open || !keyed.current) return
    keyed.current = false
    list.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus()
  }, [open])

  if (open) return <Report key={serviceKey(open)} machine={machine} lost={lost} service={open} takeFocus={keyed.current} onClose={() => onOpen(null)} troubled={troubled} />

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])]
    const here = rows.indexOf(event.target as HTMLElement)
    const to = { ArrowDown: here + 1, ArrowUp: here - 1, Home: 0, End: rows.length - 1, PageDown: here + 10, PageUp: here - 10 }[event.key]
    if (here < 0 || to === undefined) return
    event.preventDefault()
    rows[Math.min(rows.length - 1, Math.max(0, to))]?.focus()
  }

  return (
    <>
      {shown.length === 0 ? (
        services ? (
          <EmptyState title={query.trim() ? `Nothing matches “${query.trim()}”.` : "There are no services."} />
        ) : problem || lost ? (
          <EmptyState title={problem ?? "Services weren’t read before the connection closed."} />
        ) : (
          <p role="status" className="m-auto flex items-center gap-2 text-caption text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" />
            Reading services
          </p>
        )
      ) : (
        <div
          ref={list}
          data-services
          onKeyDown={onKeyDown}
          onMouseMove={() => setPointed(true)}
          onMouseLeave={() => setPointed(false)}
          onFocus={({ target }) => {
            setFocused(true)
            setCursor(target.dataset.service ?? null)
          }}
          onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setFocused(false)}
          style={{ paddingBottom: END }}
          className="soft-edges corner-scrollbar min-h-0 flex-1 overflow-y-scroll"
        >
          {shown.map((service, index) => (
            <button
              key={serviceKey(service)}
              type="button"
              data-service={serviceKey(service)}
              tabIndex={index === at ? 0 : -1}
              title={`${service.name}${service.description ? `\n${service.description}` : ""}`}
              onClick={(event) => {
                // A click by the keyboard counts no clicks.
                keyed.current = event.detail === 0
                setCursor(serviceKey(service))
                onOpen(service)
              }}
              className="flex h-9 w-full items-center gap-2 px-4 text-left text-ui -outline-offset-2 hover:bg-hover"
            >
              <span className="min-w-0 flex-1 truncate">
                <bdi>{shortName(service.name)}</bdi>
              </span>
              {service.user && <span className="shrink-0 text-caption text-muted-foreground">Yours</span>}
              <State state={service.state} />
            </button>
          ))}
        </div>
      )}
      {!lost && !troubled && problem && services && <Trouble text={problem} trying={false} onRetry={onRetry} />}
    </>
  )
}

const State = ({ state }: { state: Service["state"] }) => (
  <span className={cn("flex w-20 shrink-0 items-center justify-end gap-2 text-caption", state !== "failed" && "text-muted-foreground")}>
    {state === "failed" && <span className="size-2 rounded-full bg-peach" />}
    {WORDS[state]}
  </span>
)

/** One service and the end of its log, which leaves with it. */
function Report({ machine, lost, service: { name, user, state: listed }, takeFocus, onClose, troubled }: { machine: Machine; lost: boolean; service: Service; takeFocus: boolean; onClose(): void; troubled: boolean }) {
  const control = useControl()
  /** The log as far as it has come. It goes when the service is closed. */
  const read = useRef<Log | null>(null)
  const ask = async () => {
    const after = read.current?.cursor ?? null
    const result = await control.serviceReport(machine, name, user, after)
    if (!result.ok) return result
    // One asked twice from the same place counts once.
    if (after === (read.current?.cursor ?? null)) read.current = joinLog(read.current, result.value)
    return { ...result, value: { ...result.value, ...read.current! } }
  }
  const { value, problem, retry } = usePoll(ask, AGAIN, !lost, `${user} ${name}`)
  const state = value?.state ?? listed
  const back = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  /** At the end, where new lines come. */
  const following = useRef(true)
  useLayoutEffect(() => {
    if (takeFocus) back.current?.focus()
  }, [])
  useLayoutEffect(() => {
    const at = log.current
    if (at && following.current && getSelection()?.isCollapsed !== false) at.scrollTop = at.scrollHeight
  }, [value])

  const note = !value ? null : value.denied && value.lines.length === 0 ? `You may not read this log. Reading it needs the systemd-journal or adm group on ${machine.name}.` : value.lines.length === 0 ? "Nothing is in the log." : value.denied ? "Only a part of this log may be read." : null
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.preventDefault()
        onClose()
      }}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b pr-4 pl-2">
        <Button ref={back} variant="ghost" size="icon" aria-label="Back to the services" title="Back to the services" onClick={onClose}>
          <ArrowLeft />
        </Button>
        <span title={name} className="min-w-0 flex-1 truncate text-label">
          <bdi>{shortName(name)}</bdi>
        </span>
        {user && <span className="shrink-0 text-caption text-muted-foreground">Yours</span>}
        <State state={state} />
      </div>
      {!value ? (
        problem || lost ? (
          <EmptyState title={problem ?? "It wasn’t read before the connection closed."} />
        ) : (
          <p role="status" className="m-auto flex items-center gap-2 text-caption text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" />
            Reading
          </p>
        )
      ) : (
        <>
          <dl data-details className="corner-scrollbar grid max-h-2/5 shrink-0 grid-cols-[auto_1fr] gap-x-3 overflow-y-auto border-b px-4 py-2 text-caption select-text">
            {detailRows(value.details, sizeOf).map(({ label, value }) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 wrap-anywhere">
                  <bdi>{visible(value)}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <div
            ref={log}
            role="log"
            aria-label={`Log of ${shortName(name)}`}
            aria-live="off"
            tabIndex={0}
            onScroll={({ currentTarget: at }) => (following.current = at.scrollHeight - at.scrollTop - at.clientHeight < 18)}
            className="corner-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-2 font-mono text-meta font-normal outline-none select-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {value.lines.map(({ text, left }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines have no name of their own.
              <div key={index} dir="ltr" className={cn("wrap-anywhere whitespace-break-spaces", left && "font-sans text-caption text-muted-foreground")}>
                <bdi>{visible(text) || " "}</bdi>
              </div>
            ))}
          </div>
          {note && (
            <p role="status" className="shrink-0 border-t px-4 py-2 text-caption text-muted-foreground">
              {note}
            </p>
          )}
        </>
      )}
      {!lost && !troubled && problem && value && <Trouble text={problem} trying={false} onRetry={retry} />}
    </div>
  )
}
