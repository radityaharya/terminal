import { Dialog } from "@base-ui/react/dialog"
import { ArrowUp, Ellipsis, Pencil, Plus, X } from "lucide-react"
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Choice } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { isSame } from "@/control/merge"
import { profileOf, routeOf, settingsPage } from "@/control/store"
import type { Jump, Profile, Target } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { isComposing } from "../composing"
import { filterItems } from "../filter"
import { useApp, useControl } from "../context"
import { copyName, describeTarget, formatAddress, groupProfiles, isAddress, listed, nameFromHost, parseServer, type TypedJump, withTypedJump } from "../profiles"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { ProfileGlyph } from "../tabs"
import { backdropClass, DialogBody, DialogFooter, dialogClass, dialogTitleClass } from "@/components/ui/dialog"
import { GroupHeading, Toolbar } from "./SettingsView"

const SSH: Target = { type: "ssh", host: "", user: "", port: null, identityFiles: [], jumps: [] }
const LOCAL: Target = { type: "local", program: "", args: [], cwd: "" }

/** What a profile opens, and what depends on that. */
type Opens = Pick<Profile, "target" | "icon" | "fixedTitle">
const NEW_SERVER: Opens = { target: SSH, icon: "server", fixedTitle: true }
const NEW_PROGRAM: Opens = { target: LOCAL, icon: "terminal", fixedTitle: false }

const COLORS = [
  { value: "", label: "None" },
  { value: "#ffb38a", label: "Peach" },
  { value: "#c7b8ff", label: "Lilac" },
  { value: "#9fe3e8", label: "Aqua" },
  { value: "#f5c460", label: "Amber" },
]

export function Profiles() {
  const control = useControl()
  const settings = useApp((state) => state.settings)
  const { profiles } = settings
  const [query, setQuery] = useState("")
  const groups = useMemo(() => groupProfiles(profiles), [profiles])
  /** `before` is null for a new one. */
  const [editing, setEditing] = useState<{ profile: Profile; before: Profile | null } | null>(null)
  const asked = useApp((state) => settingsPage(state)?.editing)
  useEffect(() => {
    const profile = asked && profileOf(control.store.getState().settings, asked.profile)
    if (profile) setEditing({ profile, before: profile })
  }, [control, asked])
  const close = () => {
    setEditing(null)
    if (asked?.back && editing?.profile.id === asked.profile) control.showTerminal()
  }

  const addressOf = (profile: Profile) => [describeTarget(profile), ...routeOf(settings, profile.id).map((name) => `via ${name}`)].join(" ")

  const items = profiles.map((profile) => ({ profile, group: profile.group, label: profile.name, detail: addressOf(profile) }))
  const found = groupProfiles(filterItems(items, query).map(({ profile }) => profile))

  const [menu, setMenu] = useState<(MenuPoint & { align: "start" | "end"; profile: Profile }) | null>(null)
  const view = useRef<HTMLDivElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const editButton = (id: string) => view.current?.querySelector<HTMLElement>(`[data-edit="${CSS.escape(id)}"]`)

  const save = async (profile: Profile, before: Profile | null) => {
    const result = await control.saveProfile(profile, before)
    if (!result.ok) return result.error.message
    if (!editButton(profile.id)) flushSync(() => setQuery(""))
    editButton(profile.id)?.scrollIntoView({ block: "nearest" })
    close()
    return null
  }
  const remove = async (profile: Profile) => {
    const buttons = () => [...(view.current?.querySelectorAll<HTMLElement>("[data-more]") ?? [])]
    const at = buttons().findIndex((button) => button.dataset.more === profile.id)
    control.report(await control.deleteProfile(profile.id))
    const left = buttons()
    ;(left.find((button) => button.dataset.more === profile.id) ?? left[at] ?? left[at - 1] ?? addButton.current)?.focus()
  }
  const add = () =>
    setEditing({ profile: { id: crypto.randomUUID(), name: "", group: "", color: "", ...NEW_SERVER }, before: null })
  const open = (profile: Profile) => {
    control.showTerminal()
    control.report(control.openTab({ profile: profile.id }))
  }
  const duplicate = (profile: Profile) =>
    setEditing({ profile: { ...profile, id: crypto.randomUUID(), name: copyName(profile.name, profiles.map(({ name }) => name)) }, before: null })

  return (
    <div ref={view}>
      {/* Past the padding above it, where rows would show while they scroll. */}
      <div data-pinned className="sticky -top-3 z-10 -mx-2 bg-background px-2">
        <div className={cn(profiles.length > 0 && "border-b")}>
          <Toolbar>
            {profiles.length === 0 ? (
              <p className="min-w-0 flex-1 basis-60 text-ui text-muted-foreground">No profiles yet. A profile opens a server or a program in one step.</p>
            ) : (
              <Input
                data-find
                aria-label="Find a profile"
                placeholder="Find a profile"
                dir="auto"
                value={query}
                data-unsaved={query ? "" : undefined}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (isComposing(event.nativeEvent)) return
                  if (event.key === "Escape") setQuery("")
                  const first = found[0]?.[1][0]
                  if (event.key !== "Enter" || !query.trim() || !first) return
                  event.preventDefault()
                  open(first)
                }}
                className="flex-1 basis-60"
              />
            )}
            <Button ref={addButton} variant="outline" onClick={add}>
              <Plus /> Add profile
            </Button>
          </Toolbar>
        </div>
      </div>
      {found.map(([name, members]) => (
        <section key={name} aria-label={name}>
          <GroupHeading>
            <span dir="auto" title={name} className="block truncate text-left">
              {name}
            </span>
          </GroupHeading>
          {members.map((profile) => (
            <div key={profile.id} className="border-b">
              {/* Wider than the line, so the icon keeps some room when the row is highlighted. */}
              <div
                className="-mx-2 flex h-10 items-center gap-2 rounded-sm px-2 transition-colors hover:bg-hover"
                onContextMenu={(event) => {
                  event.preventDefault()
                  setMenu({ x: event.clientX, y: event.clientY, align: "start", profile })
                }}
              >
                <button type="button" aria-label={`Open ${profile.name}`} title="Open in a new tab" className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm text-left" onClick={() => open(profile)}>
                  <ProfileGlyph icon={profile.icon} color={profile.color} />
                  <span dir="auto" className="w-[42%] shrink-0 truncate text-left text-ui" title={profile.name}>
                    {profile.name}
                  </span>
                  <span className="min-w-0 truncate font-mono text-meta text-muted-foreground" title={addressOf(profile)}>
                    {addressOf(profile)}
                  </span>
                </button>
                <Button variant="ghost" size="icon" data-edit={profile.id} aria-label={`Edit ${profile.name}`} title="Edit" onClick={() => setEditing({ profile, before: profile })}>
                  <Pencil />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  data-more={profile.id}
                  aria-label={`More for ${profile.name}`}
                  title="More"
                  onClick={(event) => {
                    const { right, bottom } = event.currentTarget.getBoundingClientRect()
                    setMenu({ x: right, y: bottom + 4, align: "end", profile })
                  }}
                >
                  <Ellipsis />
                </Button>
              </div>
            </div>
          ))}
        </section>
      ))}
      {profiles.length > 0 && found.length === 0 && <p className="py-5 text-center text-ui wrap-anywhere text-muted-foreground">No profile matches “<bdi>{query}</bdi>”.</p>}
      <PointMenu
        point={menu}
        align={menu?.align}
        onClose={() => setMenu(null)}
        items={menu ? [{ label: "Duplicate", run: () => duplicate(menu.profile) }, { label: "Delete", run: () => void remove(menu.profile) }] : []}
      />
      {editing && (
        <ProfileDialog
          key={editing.profile.id}
          profile={editing.profile}
          title={editing.before ? "Edit profile" : "Add profile"}
          groups={groups.map(([name]) => name)}
          onCancel={close}
          onSave={(profile) => save(profile, editing.before)}
          // Opened from the terminal, it leads back there, and the terminal takes the keyboard by itself.
          finalFocus={() => control.store.getState().view.type === "settings" && (editButton(editing.profile.id) ?? true)}
        />
      )}
    </div>
  )
}

function Field({ label, detail, wrong, children }: { label: string; detail?: string; wrong?: boolean; children(id: string): ReactNode }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <label htmlFor={id} className="text-label">
        {label}
      </label>
      {children(id)}
      {detail && <p className={cn("text-caption", wrong ? "text-destructive-text" : "text-muted-foreground")}>{detail}</p>}
    </div>
  )
}

/** Whether going through `from` would lead back to `to`. */
function leadsTo(profiles: Profile[], from: string, to: string, seen: string[] = []): boolean {
  if (from === to) return true
  const target = profiles.find((profile) => profile.id === from)?.target
  if (target?.type !== "ssh" || seen.includes(from)) return false
  return target.jumps.some((jump) => jump.type === "profile" && leadsTo(profiles, jump.id, to, [...seen, from]))
}

const NOTHING_TYPED: TypedJump = { address: "", keys: "", place: null }

type JumpHostsProps = {
  own: string
  jumps: Jump[]
  onChange(jumps: Jump[]): void
  typed: TypedJump
  onType(typed: TypedJump): void
  refused: boolean
  onRefuse(): void
}

function JumpHosts({ own, jumps, onChange, typed, onType, refused, onRefuse }: JumpHostsProps) {
  const settings = useApp((state) => state.settings)
  const view = useRef<HTMLFieldSetElement>(null)
  const addressField = useRef<HTMLInputElement>(null)
  const used = (profile: string) => jumps.some((jump) => jump.type === "profile" && jump.id === profile)
  const servers = settings.profiles
    .filter((profile) => profile.target.type === "ssh" && !used(profile.id) && !leadsTo(settings.profiles, profile.id, own))
    .map((profile) => ({ value: profile.id, label: profile.name }))
  const nameOf = (jump: Jump) =>
    jump.type === "address" ? formatAddress(jump) : (profileOf(settings, jump.id)?.name ?? "A deleted profile")
  /** Moving or removing hosts would leave a half-made change pointing at the wrong one. */
  const rearrange = (next: Jump[]) => {
    if (typed.place !== null) onType(NOTHING_TYPED)
    onChange(next)
  }
  const remove = (index: number) => {
    flushSync(() => rearrange(jumps.toSpliced(index, 1)))
    const others = view.current?.querySelectorAll<HTMLElement>("[data-remove]")
    ;(others?.[index] ?? others?.[index - 1] ?? addressField.current)?.focus()
  }
  const saveTyped = () => {
    const next = withTypedJump(jumps, typed)
    if (next) {
      onChange(next)
      onType(NOTHING_TYPED)
    } else onRefuse()
    addressField.current?.focus()
  }
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || (!typed.address.trim() && !typed.keys.trim())) return
    event.preventDefault()
    saveTyped()
  }

  return (
    <fieldset ref={view} className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-label">Jump hosts</legend>
      <p className="-mt-1 text-caption text-muted-foreground">The connection goes through them in this order.</p>
      {jumps.map((jump, index) => (
        <div key={jump.type === "profile" ? jump.id : JSON.stringify(jump)} className="flex h-9 items-center gap-2 rounded-lg bg-muted pr-2 pl-3">
          <span className="font-mono text-key text-muted-foreground">{index + 1}</span>
          <span dir="auto" className="min-w-0 flex-1 truncate text-left text-ui" title={nameOf(jump)}>
            {nameOf(jump)}
          </span>
          {jump.type === "address" && jump.identityFiles.length > 0 && (
            <span className="max-w-[45%] truncate font-mono text-meta text-muted-foreground" title={jump.identityFiles.join(", ")}>
              {jump.identityFiles.join(", ")}
            </span>
          )}
          {jump.type === "address" && (
            <Button
              variant="ghost"
              size="mini"
              aria-label={`Change ${nameOf(jump)}`}
              onClick={() => {
                onType({ address: formatAddress(jump), keys: jump.identityFiles.join(", "), place: index })
                addressField.current?.focus()
              }}
            >
              <Pencil />
            </Button>
          )}
          {jumps.length > 1 && (
            <Button
              variant="ghost"
              size="mini"
              aria-label={`Use ${nameOf(jump)} earlier`}
              disabled={index === 0}
              focusableWhenDisabled
              onClick={() => rearrange(jumps.toSpliced(index - 1, 2, jump, jumps[index - 1]))}
            >
              <ArrowUp />
            </Button>
          )}
          <Button variant="ghost" size="mini" data-remove aria-label={`Remove ${nameOf(jump)}`} onClick={() => remove(index)}>
            <X />
          </Button>
        </div>
      ))}
      {servers.length > 0 && (
        <Choice value="" className="w-full" options={[{ value: "", label: "Add a saved server" }, ...servers]} onChange={(server) => server && onChange([...jumps, { type: "profile", id: server }])} />
      )}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Or an address">
          {(id) => (
            <Input
              ref={addressField}
              id={id}
              aria-invalid={refused}
              placeholder="user@host:port"
              value={typed.address}
              onChange={(event) => onType({ ...typed, address: event.target.value })}
              onKeyDown={onEnter}
            />
          )}
        </Field>
        <Field label="Its key files">
          {(id) => (
            <div className="flex w-full gap-2">
              <Input id={id} placeholder="~/.ssh/id_ed25519" value={typed.keys} onChange={(event) => onType({ ...typed, keys: event.target.value })} onKeyDown={onEnter} />
              <Button variant="outline" disabled={!typed.address.trim()} onClick={saveTyped}>
                {typed.place === null ? "Add" : "Change"}
              </Button>
            </div>
          )}
        </Field>
      </div>
      {refused && <p className="text-caption text-destructive-text">Write it as host, user@host or user@host:port.</p>}
    </fieldset>
  )
}

type DialogProps = {
  profile: Profile
  title: string
  groups: string[]
  /** Says what went wrong, if anything did. */
  onSave(profile: Profile): Promise<string | null>
  onCancel(): void
  finalFocus: Dialog.Popup.Props["finalFocus"]
}

function ProfileDialog({ profile, title, groups, onSave, onCancel, finalFocus }: DialogProps) {
  const control = useControl()
  const [draft, setDraft] = useState(profile)
  const savedPort = profile.target.type === "ssh" ? String(profile.target.port ?? "") : ""
  const [port, setPort] = useState(savedPort)
  const savedKeys = profile.target.type === "ssh" ? profile.target.identityFiles.join(", ") : ""
  const [keys, setKeys] = useState(savedKeys)
  const [tried, setTried] = useState(false)
  const [typedJump, setTypedJump] = useState(NOTHING_TYPED)
  const [jumpRefused, setJumpRefused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const groupList = useId()
  const titleSwitch = useId()
  const form = useRef<HTMLFormElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const hostField = useRef<HTMLInputElement>(null)
  const change = (next: Partial<Profile>) => setDraft((current) => ({ ...current, ...next }))
  const { target } = draft
  /** What was filled in for the other kind, for when it is chosen again. */
  const other = useRef(target.type === "ssh" ? NEW_PROGRAM : NEW_SERVER)
  const changeKind = (type: Target["type"]) => {
    if (type === target.type) return
    const next = other.current
    other.current = { target, icon: draft.icon, fixedTitle: draft.fixedTitle }
    change(next)
  }

  const badPort = port !== "" && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)
  const noHost = target.type === "ssh" && target.host.trim() === ""
  // What was there before may stay, so the rest can still be edited.
  const old = profile.target.type === "ssh" ? profile.target : null
  const badHost = target.type === "ssh" && target.host !== old?.host && !isAddress(target.host.trim())
  const badUser = target.type === "ssh" && target.user !== old?.user && !isAddress(target.user.trim())
  const server = target.type === "ssh" && target.host !== old?.host ? parseServer(target.host) : null
  const unknown = server && "unknown" in server && server.unknown
  const hostProblem = unknown ? `There is no field for ${unknown} here. Remove it, or set it in ~/.ssh/config.` : "Enter a host name or an alias."
  /** A whole address or ssh command may be typed or pasted as the host. Its parts go to their own fields. */
  const splitHost = () => {
    if (unknown) setTried(true)
    if (target.type !== "ssh" || !server || "unknown" in server || server.host === target.host.trim()) return
    change({ target: { ...target, host: server.host, user: server.user || target.user, jumps: [...target.jumps, ...server.jumps] } })
    if (server.port) setPort(String(server.port))
    if (server.identityFiles.length > 0) setKeys(server.identityFiles.join(", "))
  }
  const nameWhenEmpty = target.type === "ssh" ? nameFromHost(target.host) : target.program || "Shell"
  const submit = async () => {
    if (saving) return
    // One that was typed but not added yet belongs to the profile as well.
    const jumps = target.type === "ssh" ? withTypedJump(target.jumps, typedJump) : []
    flushSync(() => {
      setTried(true)
      setJumpRefused(jumps === null)
    })
    form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus()
    if (noHost || badHost || badUser || (target.type === "ssh" && badPort) || !jumps) return
    // A host from before may stay, even one that gives no name.
    const name = draft.name.trim() || nameWhenEmpty || (target.type === "ssh" ? target.host.trim() : "")
    setSaving(true)
    const problem = await onSave({
      ...draft,
      name,
      group: draft.group.trim(),
      target: target.type === "ssh" ? { ...target, host: target.host.trim(), user: target.user.trim(), port: port ? Number(port) : null, identityFiles: listed(keys), jumps } : target,
    })
    setSaving(false)
    setProblem(problem)
  }

  const cancel = async () => {
    const focused = document.activeElement
    const changed = !isSame(draft, profile) || port !== savedPort || keys !== savedKeys || !isSame(typedJump, NOTHING_TYPED)
    const question = { title: "Discard your changes?", detail: "What you filled in here isn’t saved.", confirm: "Discard changes" }
    if (!changed || (await control.ask(question))) onCancel()
    else if (focused instanceof HTMLElement) focused.focus()
  }

  const save = useRef(submit)
  save.current = submit

  return (
    <Dialog.Root open disablePointerDismissal onOpenChange={(open) => !open && void cancel()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdropClass} />
        <Dialog.Popup initialFocus={profile.name ? nameField : hostField} finalFocus={finalFocus} className={dialogClass("w-120")}>
          <Dialog.Title className={`${dialogTitleClass} shrink-0 border-b px-5 py-4`}>{title}</Dialog.Title>
          <form
            ref={form}
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              flushSync(splitHost)
              void save.current()
            }}
            className="flex min-h-0 flex-col"
          >
            <DialogBody>
              <div className="grid grid-cols-2 gap-4">
            <Field label="Opens">
              {(id) => (
                <Choice
                  id={id}
                  className="w-full"
                  value={target.type}
                  options={[
                    { value: "ssh", label: "A server over SSH" },
                    { value: "local", label: "A program here" },
                  ]}
                  onChange={changeKind}
                />
              )}
            </Field>
            <Field label="Name">{(id) => <Input ref={nameField} id={id} dir="auto" placeholder={nameWhenEmpty} value={draft.name} onChange={(event) => change({ name: event.target.value })} />}</Field>
            {target.type === "ssh" ? (
              <>
                <Field label="Host" wrong={tried && (noHost || badHost)} detail={tried && (noHost || badHost) ? hostProblem : "Or an alias, or a pasted ssh command"}>
                  {(id) => (
                    <Input ref={hostField} id={id} onBlur={splitHost} value={target.host} aria-invalid={tried && (noHost || badHost)} onChange={(event) => change({ target: { ...target, host: event.target.value } })} />
                  )}
                </Field>
                <Field label="User" wrong={tried && badUser} detail={tried && badUser ? "This can’t be a user name." : "Empty uses ~/.ssh/config"}>
                  {(id) => <Input id={id} value={target.user} aria-invalid={tried && badUser} onChange={(event) => change({ target: { ...target, user: event.target.value } })} />}
                </Field>
                <Field label="Port" wrong={badPort} detail={badPort ? "Between 1 and 65535" : "Empty uses ~/.ssh/config"}>
                  {(id) => <Input id={id} inputMode="numeric" placeholder="22" value={port} aria-invalid={badPort} onChange={(event) => setPort(event.target.value.trim())} />}
                </Field>
                <Field label="Key files">
                  {(id) => (
                    <Input id={id} placeholder="~/.ssh/id_ed25519" value={keys} onChange={(event) => setKeys(event.target.value)} />
                  )}
                </Field>
                <div className="col-span-2 border-y py-4">
                  <JumpHosts
                    own={profile.id}
                    jumps={target.jumps}
                    onChange={(jumps) => change({ target: { ...target, jumps } })}
                    typed={typedJump}
                    onType={(typed) => {
                      setTypedJump(typed)
                      setJumpRefused(false)
                    }}
                    refused={jumpRefused}
                    onRefuse={() => setJumpRefused(true)}
                  />
                </div>
              </>
            ) : (
              <>
                <Field label="Program" detail="Empty opens your login shell">
                  {(id) => <Input id={id} value={target.program} onChange={(event) => change({ target: { ...target, program: event.target.value } })} />}
                </Field>
                <Field label="Folder">
                  {(id) => <Input id={id} placeholder="~" value={target.cwd} onChange={(event) => change({ target: { ...target, cwd: event.target.value } })} />}
                </Field>
                <Field label="Arguments" detail="Separated by commas">
                  {(id) => (
                    <Input id={id} defaultValue={target.args.join(", ")} onChange={(event) => change({ target: { ...target, args: listed(event.target.value) } })} />
                  )}
                </Field>
              </>
            )}
            <Field label="Group">
              {(id) => (
                <>
                  <Input id={id} dir="auto" list={groupList} value={draft.group} onChange={(event) => change({ group: event.target.value })} />
                  <datalist id={groupList}>
                    {groups.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
            <Field label="Colour">
              {(id) => (
                <div className="flex w-full items-center gap-2">
                  <ProfileGlyph icon={draft.icon} color={draft.color} />
                  <Choice
                    id={id}
                    className="w-full"
                    value={draft.color}
                    options={COLORS.some(({ value }) => value === draft.color) ? COLORS : [...COLORS, { value: draft.color, label: draft.color }]}
                    onChange={(color) => change({ color })}
                  />
                </div>
              )}
            </Field>
            <div className="col-span-2 flex items-center justify-between gap-5">
              <label htmlFor={titleSwitch} className="text-ui">
                Keep this name on the tab
              </label>
              <Switch id={titleSwitch} checked={draft.fixedTitle} onCheckedChange={(fixedTitle) => change({ fixedTitle })} />
            </div>
              </div>
            </DialogBody>
            {problem && (
              <p role="alert" className="shrink-0 border-t px-5 py-3 text-ui wrap-anywhere text-destructive-text select-text">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => void cancel()}>
                Cancel
              </Button>
              <Button type="submit">Save profile</Button>
            </DialogFooter>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
