import { Dialog } from "@base-ui/react/dialog"
import { ArrowUp, Pencil, Plus, Trash2, X } from "lucide-react"
import { type ReactNode, useId, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Choice } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { profileOf, routeOf } from "@/control/store"
import type { Jump, Profile, Target } from "@/ipc/bindings"
import { useApp, useControl } from "../context"
import { describeTarget, formatAddress, groupProfiles, parseAddress } from "../profiles"
import { ProfileGlyph } from "../tabs"
import { Title } from "./SettingsView"

const SSH: Target = { type: "ssh", host: "", user: "", port: null, identityFiles: [], jumps: [] }
const LOCAL: Target = { type: "local", program: "", args: [], cwd: "" }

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
  const groups = useMemo(() => groupProfiles(profiles), [profiles])
  const [editing, setEditing] = useState<Profile | null>(null)

  const save = (next: Profile[]) => void control.changeSettings({ profiles: next }).then((result) => control.report(result))
  const add = () =>
    setEditing({ id: crypto.randomUUID(), name: "", group: "", icon: "server", color: "", fixedTitle: true, target: SSH })
  const remove = async (profile: Profile) => {
    const confirmed = await control.ask({
      title: `Delete ${profile.name}?`,
      detail: "Open tabs keep running. The server itself isn’t touched.",
      confirm: "Delete profile",
    })
    if (confirmed) save(control.store.getState().settings.profiles.filter((other) => other.id !== profile.id))
  }

  return (
    <>
      <Title
        action={
          <Button variant="outline" onClick={add}>
            <Plus /> Add profile
          </Button>
        }
      >
        Profiles
      </Title>
      {profiles.length === 0 && (
        <p className="border-t py-6 text-label text-muted-foreground">No profiles yet. A profile opens a server or a program in one step.</p>
      )}
      {groups.map(([name, members]) => (
        <section key={name} aria-label={name}>
          <h2 className="pt-4 pb-1.5 text-caption text-muted-foreground">{name}</h2>
          {members.map((profile) => (
            <div key={profile.id} className="flex h-11 items-center gap-3 border-t">
              <ProfileGlyph icon={profile.icon} color={profile.color} />
              <span className="max-w-[50%] truncate text-ui" title={profile.name}>
                {profile.name}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-caption font-medium text-muted-foreground">{[describeTarget(profile), ...routeOf(settings, profile.id).map((name) => `via ${name}`)].join(" ")}</span>
              <Button variant="ghost" size="icon" aria-label={`Edit ${profile.name}`} onClick={() => setEditing(profile)}>
                <Pencil />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Delete ${profile.name}`} onClick={() => void remove(profile)}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </section>
      ))}
      {editing && (
        <ProfileDialog
          key={editing.id}
          profile={editing}
          groups={groups.map(([name]) => name)}
          onCancel={() => setEditing(null)}
          onSave={(profile) => {
            const known = profiles.some((other) => other.id === profile.id)
            save(known ? profiles.map((other) => (other.id === profile.id ? profile : other)) : [...profiles, profile])
            setEditing(null)
          }}
        />
      )}
    </>
  )
}

function Field({ label, detail, children }: { label: string; detail?: string; children(id: string): ReactNode }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label font-medium">
        {label}
      </label>
      {children(id)}
      {detail && <p className="text-caption text-muted-foreground">{detail}</p>}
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

function JumpHosts({ own, jumps, onChange }: { own: string; jumps: Jump[]; onChange(jumps: Jump[]): void }) {
  const settings = useApp((state) => state.settings)
  const [typed, setTyped] = useState("")
  const [refused, setRefused] = useState(false)
  const id = useId()
  const used = (profile: string) => jumps.some((jump) => jump.type === "profile" && jump.id === profile)
  const servers = settings.profiles
    .filter((profile) => profile.target.type === "ssh" && !used(profile.id) && !leadsTo(settings.profiles, profile.id, own))
    .map((profile) => ({ value: profile.id, label: profile.name }))
  const nameOf = (jump: Jump) =>
    jump.type === "address" ? formatAddress(jump) : (profileOf(settings, jump.id)?.name ?? "A deleted profile")
  const addTyped = () => {
    const address = parseAddress(typed)
    setRefused(!address)
    if (!address) return
    onChange([...jumps, address])
    setTyped("")
  }

  return (
    <fieldset className="col-span-2 flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-label font-medium">Jump hosts</legend>
      {jumps.map((jump, index) => (
        <div key={jump.type === "profile" ? jump.id : formatAddress(jump)} className="flex h-8 items-center gap-2 rounded-sm border pr-1 pl-2.5">
          <span className="font-mono text-caption font-medium text-muted-foreground">{index + 1}</span>
          <span className="min-w-0 flex-1 truncate text-label">{nameOf(jump)}</span>
          {index > 0 && (
            <Button
              variant="ghost"
              size="small"
              aria-label={`Use ${nameOf(jump)} earlier`}
              onClick={() => onChange(jumps.toSpliced(index - 1, 2, jump, jumps[index - 1]))}
            >
              <ArrowUp />
            </Button>
          )}
          <Button variant="ghost" size="small" aria-label={`Remove ${nameOf(jump)}`} onClick={() => onChange(jumps.toSpliced(index, 1))}>
            <X />
          </Button>
        </div>
      ))}
      <div className="flex gap-2">
        {servers.length > 0 && (
          <Choice value="" options={[{ value: "", label: "Add a saved server" }, ...servers]} onChange={(server) => server && onChange([...jumps, { type: "profile", id: server }])} />
        )}
        <Input
          id={id}
          aria-label="Add a jump host by address"
          aria-invalid={refused}
          placeholder="or user@host:port"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value)
            setRefused(false)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            event.preventDefault()
            addTyped()
          }}
          className="flex-1"
        />
        <Button variant="outline" disabled={!typed} onClick={addTyped}>
          Add
        </Button>
      </div>
      <p className="text-caption text-muted-foreground">
        {refused ? "Write it as host, user@host or user@host:port." : "The connection goes through them in this order."}
      </p>
    </fieldset>
  )
}

type DialogProps = { profile: Profile; groups: string[]; onSave(profile: Profile): void; onCancel(): void }

function ProfileDialog({ profile, groups, onSave, onCancel }: DialogProps) {
  const [draft, setDraft] = useState(profile)
  const [port, setPort] = useState(profile.target.type === "ssh" ? String(profile.target.port ?? "") : "")
  const [tried, setTried] = useState(false)
  const groupList = useId()
  const change = (next: Partial<Profile>) => setDraft((current) => ({ ...current, ...next }))
  const { target } = draft

  const badPort = port !== "" && !(Number.isInteger(Number(port)) && Number(port) >= 1 && Number(port) <= 65535)
  const noHost = target.type === "ssh" && target.host.trim() === ""
  const submit = () => {
    setTried(true)
    if (noHost || (target.type === "ssh" && badPort)) return
    const name = draft.name.trim() || (target.type === "ssh" ? target.host.trim() : target.program || "Shell")
    onSave({
      ...draft,
      name,
      group: draft.group.trim(),
      target: target.type === "ssh" ? { ...target, host: target.host.trim(), user: target.user.trim(), port: port ? Number(port) : null } : target,
    })
  }
  const lines = (text: string) => text.split(",").map((part) => part.trim()).filter(Boolean)

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-40 max-h-[calc(100vh-1.5rem)] w-120 max-w-[calc(100vw-1.5rem)] -translate-1/2 animate-enter overflow-y-auto rounded-2xl bg-card p-5 shadow-float outline-none">
          <Dialog.Title className="font-display text-sub font-bold tracking-tight">{profile.name ? "Edit profile" : "Add profile"}</Dialog.Title>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              submit()
            }}
            className="mt-4 grid grid-cols-2 gap-4"
          >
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
                  onChange={(type) => change(type === "ssh" ? { target: SSH, icon: "server", fixedTitle: true } : { target: LOCAL, icon: "terminal", fixedTitle: false })}
                />
              )}
            </Field>
            <Field label="Name">{(id) => <Input id={id} value={draft.name} onChange={(event) => change({ name: event.target.value })} />}</Field>
            {target.type === "ssh" ? (
              <>
                <Field label="Host" detail={tried && noHost ? "Enter a host name or an alias." : "Or an alias from ~/.ssh/config"}>
                  {(id) => (
                    <Input id={id} value={target.host} aria-invalid={tried && noHost} onChange={(event) => change({ target: { ...target, host: event.target.value } })} />
                  )}
                </Field>
                <Field label="User" detail="Empty uses ~/.ssh/config">
                  {(id) => <Input id={id} value={target.user} onChange={(event) => change({ target: { ...target, user: event.target.value } })} />}
                </Field>
                <Field label="Port" detail={badPort ? "Between 1 and 65535" : undefined}>
                  {(id) => <Input id={id} inputMode="numeric" placeholder="22" value={port} aria-invalid={badPort} onChange={(event) => setPort(event.target.value.trim())} />}
                </Field>
                <Field label="Key files">
                  {(id) => (
                    <Input
                      id={id}
                      placeholder="~/.ssh/id_ed25519"
                      defaultValue={target.identityFiles.join(", ")}
                      onChange={(event) => change({ target: { ...target, identityFiles: lines(event.target.value) } })}
                    />
                  )}
                </Field>
                <JumpHosts own={profile.id} jumps={target.jumps} onChange={(jumps) => change({ target: { ...target, jumps } })} />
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
                    <Input id={id} defaultValue={target.args.join(", ")} onChange={(event) => change({ target: { ...target, args: lines(event.target.value) } })} />
                  )}
                </Field>
              </>
            )}
            <Field label="Group">
              {(id) => (
                <>
                  <Input id={id} list={groupList} value={draft.group} onChange={(event) => change({ group: event.target.value })} />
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
                <Choice
                  id={id}
                  className="w-full"
                  value={draft.color}
                  options={COLORS.some(({ value }) => value === draft.color) ? COLORS : [...COLORS, { value: draft.color, label: draft.color }]}
                  onChange={(color) => change({ color })}
                />
              )}
            </Field>
            <Field label="Keep this name as the title">
              {(id) => <Switch id={id} checked={draft.fixedTitle} onCheckedChange={(fixedTitle) => change({ fixedTitle })} />}
            </Field>
            <div className="col-span-2 flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={onCancel}>
                Cancel
              </Button>
              <Button type="submit">Save profile</Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
