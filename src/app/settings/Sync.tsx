import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ChangeEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { failed, type Result } from "@/control/result"
import { inWords, previewLines } from "@/control/sync"
import { useScanner } from "../Scanner"
import type { SyncBackend } from "@/ipc/backend"
import type { Code, SetupCode, SetupStep, SyncPreview, SyncStatus } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "../context"
import { FieldRow } from "./Ai"
import { GroupHeading, rowClass, Setting } from "./SettingsView"

const SHORTEST = 12

/** Runs one thing at a time and keeps what went wrong. A newer one, such as a cancel, takes the place of the last. */
function useWork() {
  const control = useControl()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const run = async <T,>(ask: (sync: SyncBackend) => Promise<T>): Promise<Result<T>> => {
    const turn = ++latest.current
    setBusy(true)
    setError(null)
    const result = await control.withSync(ask)
    if (turn !== latest.current) return failed("refused", "Something else was asked for meanwhile.")
    setBusy(false)
    if (!result.ok) setError(result.error.message)
    return result
  }
  return { busy, error, run, forget: () => setError(null) }
}

const Problem = ({ children }: { children: ReactNode }) =>
  children && (
    <p role="alert" className="pt-4 text-ui text-destructive-text select-text">
      {children}
    </p>
  )

/** Escape in a field only leaves the form it is in. */
const onEscape = (leave: () => void) => (event: KeyboardEvent) => {
  if (event.key === "Escape" && event.target instanceof HTMLInputElement) leave()
}

const Actions = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2 py-4">{children}</div>

export function Sync() {
  const control = useControl()
  const status = useApp((state) => state.sync)
  const [joining, setJoining] = useState<SetupStep | null>(null)
  useEffect(() => {
    void control.withSync((sync) => sync.status()).then((result) => result.ok && control.syncChanged(result.value))
  }, [control])
  if (!status.on || joining) return <Setup first={joining} onEnd={() => setJoining(null)} />
  return <On status={status} onJoin={setJoining} />
}

/* Turning it on */

/** Until the app closes. Only what reads as an address, so a token or code in the wrong field is never kept. */
let keptAddress = ""
const isBucketAddress = (text: string) => /^https:\/\/[\w.-]+(\/[\w.-]*)?\/?$/.test(text.trim())

function Setup({ first, onEnd }: { first: SetupStep | null; onEnd(): void }) {
  const { busy, error, run, forget } = useWork()
  const [step, setStep] = useState(first)
  const [withCode, setWithCode] = useState(false)
  const [address, setAddress] = useState(keptAddress)
  const [secret, setSecret] = useState("")
  const [preview, setPreview] = useState<SyncPreview | null>(null)
  /** What the button is waiting for. */
  const [doing, setDoing] = useState<string | null>(null)

  const scanner = useScanner()
  /** A phone reads the code another computer shows, so nobody has to type it. */
  const scans = !useApp((state) => state.localShells)

  const typeAddress = (text: string) => {
    setAddress(text)
    keptAddress = isBucketAddress(text) ? text : ""
  }
  const connect = async (scanned?: string) => {
    setDoing("Connecting…")
    const result = await run((sync) => (scanned !== undefined ? sync.connectWithCode(scanned) : withCode ? sync.connectWithCode(secret) : sync.connect(address, secret)))
    setDoing(null)
    if (!result.ok) return
    setSecret("")
    setStep(result.value)
  }
  const scan = async () => {
    forget()
    const text = await scanner.scan()
    if (text !== null) await connect(text)
  }
  const unlock = async (passphrase: string) => {
    const result = await run((sync) => sync.unlock(passphrase))
    if (result.ok) setPreview(result.value)
  }
  const confirm = async () => {
    const result = await run((sync) => sync.confirm())
    if (!result.ok) return
    setPreview(null)
    if (result.value === "on") {
      keptAddress = ""
      onEnd()
    } else setStep(result.value)
  }
  const cancel = () => {
    setDoing(busy ? "Cancelling…" : null)
    void run((sync) => sync.cancel()).then(() => setDoing(null))
    setPreview(null)
    setStep(null)
    onEnd()
  }

  if (preview)
    return (
      <>
        <div className="py-4">
          <h2 className="text-ui">What happens when you turn it on</h2>
          <ul className="mt-2 flex flex-col gap-1 text-ui text-muted-foreground">
            {previewLines(preview).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <Problem>{error}</Problem>
        <Actions>
          <Button disabled={busy} focusableWhenDisabled onClick={() => void confirm()}>
            {busy ? "Turning on…" : "Turn on sync"}
          </Button>
          <Button variant="outline" disabled={busy} onClick={cancel}>
            Cancel
          </Button>
        </Actions>
      </>
    )

  if (step === "make") return <NewPassphrase confirm="Continue" busy={busy} error={error} onCancel={cancel} onDone={(passphrase) => void unlock(passphrase)} />
  if (step === "join") return <KnownPassphrase busy={busy} error={error} onCancel={cancel} onDone={(passphrase) => void unlock(passphrase)} />

  /** The first Escape only takes back what was typed. */
  const secretProps = {
    "data-unsaved": secret === "" ? undefined : "",
    onChange: (event: ChangeEvent<HTMLInputElement>) => setSecret(event.target.value),
    onKeyDown: (event: KeyboardEvent) => event.key === "Escape" && setSecret(""),
  }
  const ready = secret.trim() !== "" && (withCode || address.trim() !== "")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !busy) void connect()
      }}
    >
      <p className="py-4 text-ui text-muted-foreground">
        Keeps profiles, settings, themes and shortcuts the same on your computers. They’re encrypted here, then stored in a Cloudflare R2 bucket that belongs to you.
      </p>
      {withCode ? (
        <FieldRow id="sync-code" label="Setup code" detail="On a computer that syncs already, open Settings, Sync, and show its setup code.">
          <Input id="sync-code" type="password" placeholder="terminal-sync:1:…" value={secret} autoFocus {...secretProps} />
        </FieldRow>
      ) : (
        <>
          <FieldRow id="sync-address" label="Bucket address" detail="The S3 API address in the bucket’s settings at Cloudflare">
            <Input id="sync-address" placeholder="https://<account>.r2.cloudflarestorage.com/<bucket>" value={address} onChange={(event) => typeAddress(event.target.value)} className="font-mono text-meta" />
          </FieldRow>
          <FieldRow id="sync-token" label="API token" detail="Needs Object Read & Write for this bucket only. Your sign-in is saved in the system keyring.">
            <Input id="sync-token" type="password" value={secret} {...secretProps} />
          </FieldRow>
        </>
      )}
      <Problem>{error ?? scanner.error}</Problem>
      {scanner.view}
      <Actions>
        {scans && (
          <Button type="button" disabled={busy} onClick={() => void scan()}>
            Scan QR code
          </Button>
        )}
        <Button type="submit" disabled={busy || !ready} focusableWhenDisabled={busy}>
          {doing ?? "Continue"}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            forget()
            setSecret("")
            setWithCode(!withCode)
          }}
        >
          {withCode ? "Use an address and token" : "Use a setup code"}
        </Button>
      </Actions>
    </form>
  )
}

type PassphraseProps = { busy: boolean; error: string | null; onCancel(): void; onDone(passphrase: string): void }

function KnownPassphrase({ busy, error, onCancel, onDone }: PassphraseProps) {
  const [passphrase, setPassphrase] = useState("")
  return (
    <form
      onKeyDown={onEscape(onCancel)}
      onSubmit={(event) => {
        event.preventDefault()
        if (passphrase && !busy) onDone(passphrase)
      }}
    >
      <FieldRow id="sync-passphrase" label="Passphrase" detail="This bucket has synced data already. Enter the passphrase you chose on the first device.">
        <Input id="sync-passphrase" data-unsaved type="password" autoFocus value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
      </FieldRow>
      <Problem>{error}</Problem>
      <Actions>
        <Button type="submit" disabled={busy || !passphrase} focusableWhenDisabled={busy}>
          {busy ? "Checking…" : "Continue"}
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </Actions>
    </form>
  )
}

function NewPassphrase({ busy, error, onCancel, onDone, confirm, inItem, dangerous }: PassphraseProps & { confirm: string; /** The button that opened it cancels it too. */ inItem?: boolean; dangerous?: boolean }) {
  const control = useControl()
  const [passphrase, setPassphrase] = useState("")
  const [again, setAgain] = useState("")
  /** One that was made here is shown, so it can be written down. */
  const [made, setMade] = useState(false)
  const long = [...passphrase.trim().normalize("NFKC")].length >= SHORTEST
  const same = passphrase.trim() === again.trim()
  const [left, setLeft] = useState(false)
  /** While it is being typed, a part of it is no mistake. */
  const different = again !== "" && !same && (left || !passphrase.trim().startsWith(again.trim()))
  const ready = long && same && !busy
  const make = async () => {
    const result = await control.withSync((sync) => sync.madePassphrase())
    if (!result.ok) return control.report(result)
    setPassphrase(result.value)
    setAgain("")
    setMade(true)
  }
  return (
    <form
      onKeyDown={onEscape(onCancel)}
      onSubmit={(event) => {
        event.preventDefault()
        if (ready) onDone(passphrase)
      }}
    >
      <FieldRow id="sync-new" label="New passphrase" detail={made ? "Save it in your password manager now. It isn’t shown again." : `At least ${SHORTEST} characters. Your other devices need it to join.`}>
        <Input
          id="sync-new"
          data-unsaved
          type={made ? "text" : "password"}
          autoFocus
          value={passphrase}
          onChange={(event) => {
            setPassphrase(event.target.value)
            setMade(false)
          }}
          className={cn(made && "font-mono text-meta")}
        />
        {made && (
          <Button variant="outline" onClick={() => void control.copyText(passphrase).then((result) => (result.ok ? control.notify("Passphrase copied.") : control.report(result)))}>
            Copy
          </Button>
        )}
        <Button variant="outline" onClick={() => void make()}>
          {made ? "Make another" : "Make one"}
        </Button>
      </FieldRow>
      <FieldRow id="sync-again" label="The same passphrase again" detail={different ? "The two are different." : "Nobody can recover it. Without it, the synced data can’t be read."}>
        <Input id="sync-again" data-unsaved type="password" value={again} aria-invalid={different} onFocus={() => setLeft(false)} onBlur={() => setLeft(true)} onChange={(event) => setAgain(event.target.value)} />
      </FieldRow>
      <Problem>{error}</Problem>
      <Actions>
        <Button type="submit" variant={dangerous ? "destructive" : "default"} disabled={!ready} focusableWhenDisabled={busy}>
          {busy ? "Working…" : confirm}
        </Button>
        {!inItem && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </Actions>
    </form>
  )
}

/* While it is on */

function timeOf(milliseconds: number): string {
  const time = new Date(milliseconds)
  const clock = time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  return time.toDateString() === new Date().toDateString() ? `at ${clock}` : `on ${time.toLocaleDateString([], { day: "numeric", month: "long" })} at ${clock}`
}

type Open = "token" | "passphrase" | "code" | "over"

/** Trouble that a new sync alone can’t end. */
const REMEDIES: Partial<Record<Code, "join" | Open>> = { refused: "token", vault_changed: "join", vault_gone: "join" }

/** Trouble that ends by itself. */
const PASSING: Code[] = ["offline", "busy"]

function On({ status, onJoin }: { status: SyncStatus; onJoin(step: SetupStep): void }) {
  const control = useControl()
  const { busy, error, run, forget } = useWork()
  const [open, setOpen] = useState<Open | null>(null)
  const { trouble, syncing, lastSync } = status
  const remedy = trouble && REMEDIES[trouble.code]
  const show = (id: Open | null) => {
    forget()
    setOpen(id)
  }
  const close = () => show(null)

  /** The question takes the focus, so it comes back afterwards. */
  const ask = async (question: Parameters<typeof control.ask>[0]) => {
    const focused = document.activeElement
    const accepted = await control.ask(question)
    if (focused instanceof HTMLElement) focused.focus()
    return accepted
  }
  const joinAgain = async () => {
    const result = await run((sync) => sync.connectAgain())
    if (result.ok) onJoin(result.value)
  }
  const turnOff = async () => {
    const question = { title: "Turn off sync on this computer?", detail: "Your profiles, settings and keys stay here, and the synced data stays in the bucket.", confirm: "Turn off" }
    if (await ask(question)) control.report(await control.withSync((sync) => sync.turnOff()))
  }
  const startOver = async (passphrase: string) => {
    const question = {
      title: "Start over with what is on this computer?",
      detail: "It replaces the synced data. Every other device has to join again, and keys that are only in the bucket are lost.",
      confirm: "Start over",
    }
    if (!(await ask(question))) return
    const result = await run((sync) => sync.startOver(passphrase))
    if (result.ok) close()
  }
  const changePassphrase = async (passphrase: string) => {
    const result = await run((sync) => sync.changePassphrase(passphrase))
    if (!result.ok) return
    close()
    control.notify("The passphrase was changed. New devices need the new one.")
  }
  const toggle = (id: Open) => show(open === id ? null : id)

  return (
    <>
      <div className={cn(rowClass, "justify-between gap-5")}>
        <div className="min-w-0" role="status">
          <p className={cn("text-ui", trouble && !syncing && !PASSING.includes(trouble.code) && "text-destructive-text")}>{syncing ? "Syncing…" : trouble ? inWords(trouble) : lastSync ? "Everything is synced" : "Waiting for the first sync"}</p>
          <p className="truncate text-caption text-muted-foreground" title={status.address}>
            {lastSync ? `Last synced ${timeOf(lastSync)}` : "Not synced yet"}, bucket {status.address.split("/").at(-1)}
          </p>
          <Problem>{open === null && error}</Problem>
        </div>
        {remedy === "join" ? (
          <Button disabled={busy} focusableWhenDisabled onClick={() => void joinAgain()}>
            {trouble?.code === "vault_gone" ? "Set up again" : "Enter passphrase"}
          </Button>
        ) : remedy ? (
          <Button disabled={open === remedy} onClick={() => show(remedy)}>Replace token</Button>
        ) : (
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" disabled={syncing} focusableWhenDisabled onClick={() => void run((sync) => sync.now())}>
              Sync now
            </Button>
            {trouble?.code === "damaged" && (
              <Button variant="outline" disabled={open === "over"} onClick={() => show("over")}>
                Start over
              </Button>
            )}
          </div>
        )}
      </div>

      <Keys status={status} />

      <GroupHeading>Access</GroupHeading>
      <Item label="Setup code" detail="Brings another device to this bucket. It still needs the passphrase." button={open === "code" ? "Hide" : "Show"} onClick={() => toggle("code")}>
        {open === "code" && <ShownCode />}
      </Item>
      <Item label="API token" detail="If the old one was deleted or has expired. This computer stays joined." button={open === "token" ? "Cancel" : "Replace"} onClick={() => toggle("token")}>
        {open === "token" && <Token onDone={close} />}
      </Item>
      <Item label="Passphrase" detail="Changing it doesn’t lock out someone who knew the old one. Starting over does." button={open === "passphrase" ? "Cancel" : "Change"} onClick={() => toggle("passphrase")}>
        {open === "passphrase" && <NewPassphrase inItem confirm="Change passphrase" busy={busy} error={error} onCancel={close} onDone={(passphrase) => void changePassphrase(passphrase)} />}
      </Item>

      <GroupHeading>Stop</GroupHeading>
      <Item label="Turn off on this computer" detail="Forgets the bucket here. Nothing is deleted, here or there." button="Turn off" onClick={() => void turnOff()} />
      <Item label="Start over" detail="Replaces the synced data with what is on this computer. Other devices have to join again." button={open === "over" ? "Cancel" : "Start over"} onClick={() => toggle("over")}>
        {open === "over" && <NewPassphrase inItem confirm="Start over" dangerous busy={busy} error={error} onCancel={close} onDone={(passphrase) => void startOver(passphrase)} />}
      </Item>
    </>
  )
}

function Item({ label, detail, button, onClick, children }: { label: string; detail: string; button: string; onClick(): void; children?: ReactNode }) {
  const view = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const open = Boolean(children)
  useEffect(() => {
    if (!open) return
    view.current?.scrollIntoView({ block: "nearest" })
    // What had the focus in there is gone by then. Another part that opened has it already.
    return () => {
      if (document.activeElement === document.body) toggle.current?.focus()
    }
  }, [open])
  return (
    <div ref={view} className="scroll-my-3 border-b last:border-b-0">
      <div className={cn(rowClass, "justify-between gap-5 border-b-0")}>
        <div className="min-w-0">
          <p className="text-ui">{label}</p>
          <p className="text-caption text-muted-foreground">{detail}</p>
        </div>
        <Button ref={toggle} variant="outline" aria-label={`${button}: ${label}`} onClick={onClick}>
          {button}
        </Button>
      </div>
      {children}
    </div>
  )
}

function Token({ onDone }: { onDone(): void }) {
  const control = useControl()
  const { busy, error, run } = useWork()
  const [token, setToken] = useState("")
  const save = async () => {
    const result = await run((sync) => sync.replaceToken(token))
    if (!result.ok) return
    control.notify("The new token is in use.")
    onDone()
  }
  return (
    <form
      className="flex flex-col gap-2 pb-4"
      onKeyDown={onEscape(onDone)}
      onSubmit={(event) => {
        event.preventDefault()
        if (token.trim() && !busy) void save()
      }}
    >
      <div className="flex gap-2">
        <Input data-unsaved type="password" aria-label="New API token" placeholder="New token" autoFocus value={token} onChange={(event) => setToken(event.target.value)} />
        <Button type="submit" disabled={busy || !token.trim()} focusableWhenDisabled={busy}>
          {busy ? "Checking…" : "Use token"}
        </Button>
      </div>
      <Problem>{error}</Problem>
    </form>
  )
}

function ShownCode() {
  const control = useControl()
  const { error, run } = useWork()
  const [code, setCode] = useState<SetupCode | null>(null)
  useEffect(() => {
    void run((sync) => sync.setupCode()).then((result) => result.ok && setCode(result.value))
  }, [control])
  const view = useRef<HTMLDivElement>(null)
  useEffect(() => {
    view.current?.scrollIntoView({ block: "nearest" })
  }, [code])
  if (!code) return <Problem>{error}</Problem>
  return (
    <div ref={view} className="flex flex-wrap items-start gap-5 pb-4">
      {/* Always dark on white, with the empty edge that scanners need. */}
      <svg role="img" aria-label="The setup code as a QR code" viewBox={`-4 -4 ${code.size + 8} ${code.size + 8}`} shapeRendering="crispEdges" className="size-56 shrink-0 rounded-lg bg-[#fff]">
        <path d={code.path} fill="#000" />
      </svg>
      <div className="flex min-w-56 flex-1 flex-col items-start gap-3">
        <p className="max-h-32 w-full overflow-y-auto rounded-lg border bg-panel p-3 font-mono text-meta break-all select-text">{code.text}</p>
        <Button variant="outline" onClick={() => void control.copyText(code.text).then((result) => (result.ok ? control.notify("Setup code copied.") : control.report(result)))}>
          Copy
        </Button>
        <p className="text-caption text-muted-foreground">Treat it like a password. Whoever has it can delete the synced data, but can’t read it without the passphrase.</p>
      </div>
    </div>
  )
}

/* Keys */

const kindOf = (kind: string) => kind.replace(/^ssh-|-nistp\d+$/g, "").replace("ecdsa-sha2", "ecdsa").toUpperCase()

const KeyLine = ({ name, kind, encrypted, fingerprint, note, children }: { name: string; kind: string; encrypted: boolean; fingerprint: string; note?: string | false; children: ReactNode }) => (
  <div className={cn(rowClass, "justify-between gap-5")}>
    <div className="min-w-0">
      <p className="truncate text-ui" title={name}>
        {name}
      </p>
      <p className="truncate text-caption text-muted-foreground" title={fingerprint}>
        {kindOf(kind)}, {encrypted ? "has a passphrase" : "no passphrase"}, {note && `${note}, `}<span className="font-mono text-[11px]">{fingerprint}</span>
      </p>
    </div>
    {children}
  </div>
)

function Keys({ status }: { status: SyncStatus }) {
  const control = useControl()
  const queries = useQueryClient()
  const asked = async <T,>(ask: (sync: SyncBackend) => Promise<T>) => {
    const result = await control.withSync(ask)
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }
  const local = useQuery({ queryKey: ["sync-local-keys"], enabled: status.keys, queryFn: () => asked((sync) => sync.localKeys()) })
  const bucket = useQuery({ queryKey: ["sync-bucket-keys", status.lastSync], enabled: status.keys && !status.syncing, placeholderData: keepPreviousData, queryFn: () => asked((sync) => sync.bucketKeys()) })
  const here = local.data ?? []
  const elsewhere = (bucket.data ?? []).filter((key) => !here.some((own) => own.fingerprint === key.fingerprint))
  const inBucket = (fingerprint: string) => (bucket.data ?? []).some((key) => key.fingerprint === fingerprint)
  const choose = (ask: (sync: SyncBackend) => Promise<void>) => void control.withSync(ask).then((result) => control.report(result))
  const save = async (fingerprint: string) => {
    const result = await control.withSync((sync) => sync.saveKey(fingerprint))
    if (!result.ok) return control.report(result)
    control.notify(`The key was saved as ${result.value}.`)
    void queries.invalidateQueries({ queryKey: ["sync-local-keys"] })
  }
  return (
    <>
      <GroupHeading>Keys</GroupHeading>
      <Setting
        label="Sync keys"
        detail={
          status.keys
            ? "Only the keys you turn on below. Turning this off leaves them in the bucket, so turn a key off first to take it out."
            : "Puts private keys you pick in the bucket, encrypted. Whoever gets the token and the passphrase can use them."
        }
      >
        {(id) => <Switch id={id} checked={status.keys} onCheckedChange={(on) => choose((sync) => sync.chooseKeys(on))} />}
      </Setting>
      {status.leaving > 0 && (
        <p role="status" className="py-3 text-ui text-muted-foreground">
          {status.leaving === 1 ? "One key you turned off is" : `${status.leaving} keys you turned off are`} deleted from the bucket with the next sync.
        </p>
      )}
      {status.keys && (
        <>
          <Setting label="AI key" detail="The key for your AI server. It’s only ever sent to that server.">
            {(id) => <Switch id={id} checked={status.aiKey} onCheckedChange={(on) => choose((sync) => sync.chooseAiKey(on))} />}
          </Setting>
          <GroupHeading>SSH keys on this computer</GroupHeading>
          <p className="pb-2 text-caption text-muted-foreground">Turning a key off deletes it from the bucket. Other devices keep the copy they have.</p>
          {local.data && here.length === 0 && <p className="py-2 text-ui text-muted-foreground">There are no private keys in ~/.ssh or in your profiles.</p>}
          {here.map((key) => (
            <KeyLine key={key.fingerprint} name={key.path} {...key} note={!status.picked.includes(key.fingerprint) && inBucket(key.fingerprint) && "still in the bucket"}>
              <Switch aria-label={`Sync ${key.path}`} checked={status.picked.includes(key.fingerprint)} onCheckedChange={(on) => choose((sync) => sync.chooseKey(key.fingerprint, on))} />
            </KeyLine>
          ))}
          <Problem>{local.error?.message}</Problem>
          {(elsewhere.length > 0 || bucket.error) && <GroupHeading>SSH keys only in the bucket</GroupHeading>}
          {elsewhere.map((key) =>
            key.kind ? (
              <KeyLine key={key.fingerprint} {...key} name={key.name || "Unnamed key"}>
                <Button variant="outline" onClick={() => void save(key.fingerprint)}>
                  Save to ~/.ssh
                </Button>
              </KeyLine>
            ) : (
              <p key={key.fingerprint} className="py-3 text-ui text-muted-foreground">
                One key isn’t what it says it is, so it can’t be saved.
              </p>
            ),
          )}
          {bucket.error && <p className="py-2 text-ui text-muted-foreground">{bucket.error.message}</p>}
        </>
      )}
    </>
  )
}
