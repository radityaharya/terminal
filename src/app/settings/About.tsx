import { Dialog } from "@base-ui/react/dialog"
import { useQuery } from "@tanstack/react-query"
import { ArrowUpRight } from "lucide-react"
import { type ReactNode, useState } from "react"
import { Button } from "@/components/ui/button"
import { backdropClass, DialogFooter, dialogClass, dialogTitleClass } from "@/components/ui/dialog"
import type { AppState } from "@/control/store"
import type { About as Facts } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import icon from "../../../src-tauri/icons/icon.svg"
import licence from "../../../LICENSE?raw"
import { useApp, useControl } from "../context"
import { percent } from "../Update"
import { GroupHeading, rowClass, Toggle } from "./SettingsView"

const HOME = "https://github.com/radityaharya/terminal"

export function About() {
  const control = useControl()
  const { data: facts } = useQuery({ queryKey: ["about"], queryFn: control.about, staleTime: Number.POSITIVE_INFINITY })
  const [reading, setReading] = useState<"licence" | "notices" | null>(null)
  const open = (path: string) => () => void control.openLink(HOME + path).then((result) => control.report(result))
  const copy = async (facts: Facts) => {
    const result = await control.copyText(inWords(facts))
    if (result.ok) control.notify("Copied.")
    else control.report(result)
  }
  return (
    <>
      <header className="flex items-center gap-4 pt-4 pb-3">
        <img src={icon} alt="" className="-ml-1 size-16" />
        <div className="min-w-0">
          <h1 className="font-display text-sub">Terminal</h1>
          <p className="text-ui text-muted-foreground select-text">{facts && `Version ${facts.version}`}</p>
        </div>
      </header>
      <GroupHeading>Updates</GroupHeading>
      <UpdateRow />
      <Toggle setting="checkUpdates" label="Check automatically" detail="Asks GitHub every few hours. Nothing is installed until you say so." />
      <GroupHeading>Help</GroupHeading>
      <Row label="What’s new" detail="The changes in this version">
        <LinkButton label="Open what’s new" disabled={!facts} onClick={open(`/releases/tag/v${facts?.version}`)} />
      </Row>
      <Row label="Report a problem" detail="Opens a new issue on GitHub">
        <LinkButton label="Open a new issue" onClick={open("/issues/new")} />
      </Row>
      <Row label="Source code" detail={HOME.replace("https://", "")}>
        <LinkButton label="Open the source code" onClick={open("")} />
      </Row>
      <GroupHeading>This computer</GroupHeading>
      <Row label="System" detail={facts && [facts.system, facts.desktop, facts.webKit && `WebKitGTK ${facts.webKit}`].filter(Boolean).join(" · ")}>
        <Button variant="outline" disabled={!facts} title="Copies the version and system, for a problem report" onClick={() => facts && void copy(facts)}>
          Copy details
        </Button>
      </Row>
      <Row label="Settings folder" detail={facts?.settingsFolder}>
        <Button variant="outline" onClick={() => void control.openSettingsFolder().then((result) => control.report(result))}>
          Open folder
        </Button>
      </Row>
      <GroupHeading>Licences</GroupHeading>
      <Row label="Terminal" detail="MIT licence">
        <Button variant="outline" aria-label="Read the licence of Terminal" onClick={() => setReading("licence")}>
          Read
        </Button>
      </Row>
      <Row label="Third-party software" detail="What Terminal is built with, and its licences">
        <Button variant="outline" aria-label="Read the third-party licences" onClick={() => setReading("notices")}>
          Read
        </Button>
      </Row>
      {reading && <Reader title={reading === "licence" ? "MIT licence" : "Third-party software"} notices={reading === "notices"} onClose={() => setReading(null)} />}
    </>
  )
}

const inWords = ({ version, system, desktop, webKit }: Facts) => [`Terminal ${version}`, system, desktop, `WebKitGTK ${webKit}`].join("\n")

function Row({ label, detail, children }: { label: string; detail?: string; children: ReactNode }) {
  return (
    <div className={cn(rowClass, "justify-between gap-5")}>
      <div className="min-w-0 flex-1 basis-40">
        <p className="text-ui">{label}</p>
        <p className="min-h-4 text-caption wrap-anywhere text-muted-foreground select-text">{detail}</p>
      </div>
      {children}
    </div>
  )
}

const LinkButton = ({ label, ...props }: { label: string; disabled?: boolean; onClick(): void }) => (
  <Button variant="outline" aria-label={label} {...props}>
    Open
    <ArrowUpRight />
  </Button>
)

function whenLooked(at: number): string {
  const then = new Date(at)
  const today = then.toDateString() === new Date().toDateString()
  return `Checked ${today ? "at" : "on"} ${then.toLocaleString([], today ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" })}`
}

function statusOf({ update, looked }: Pick<AppState, "update" | "looked">): { label: string; detail: string } {
  if (update?.step === "ready") return { label: `Terminal ${update.version} is installed`, detail: "Restart to use it. Programs running in your tabs stop." }
  if (update?.step === "installing") return { label: `Installing Terminal ${update.version}`, detail: update.share < 1 ? `Downloading, ${percent(update)}` : "Installing…" }
  if (looked.busy) return { label: "Looking for updates…", detail: "" }
  if (looked.error) return { label: "Couldn’t look for updates", detail: looked.error }
  if (update) return { label: `Terminal ${update.version} is available`, detail: update.installable ? "You can go on working while it installs." : "Download it from the release page." }
  return looked.at ? { label: "You have the newest version", detail: whenLooked(looked.at) } : { label: "Updates", detail: "Not checked since Terminal started" }
}

function UpdateRow() {
  const control = useControl()
  const update = useApp((state) => state.update)
  const looked = useApp((state) => state.looked)
  const { label, detail } = statusOf({ update, looked })
  const look = () => update && void control.openLink(update.page).then((result) => control.report(result))
  return (
    <div className={cn(rowClass, "flex-wrap justify-between gap-x-5 gap-y-2")}>
      <div role="status" className="min-w-0 flex-1 basis-60">
        <p className="text-ui">{label}</p>
        <p className="min-h-4 text-caption wrap-anywhere text-muted-foreground">{detail}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        {update && update.step !== "ready" && update.installable && (
          <Button variant="outline" onClick={look}>
            What’s new
          </Button>
        )}
        {update?.step === "ready" ? (
          <Button onClick={() => void control.quit(true).then((result) => control.report(result))}>Restart</Button>
        ) : update ? (
          <Button
            disabled={update.step === "installing"}
            focusableWhenDisabled
            onClick={update.installable ? () => void control.installUpdate().then((result) => control.report(result)) : look}
          >
            {update.installable ? "Install" : "Open page"}
          </Button>
        ) : (
          <Button variant="outline" disabled={looked.busy} focusableWhenDisabled onClick={() => void control.checkUpdates(true)}>
            Check now
          </Button>
        )}
      </div>
    </div>
  )
}

const RULE = `\n\n${"-".repeat(72)}\n\n`

async function readNotices(): Promise<string> {
  const answer = await fetch("/notices.txt")
  if (!answer.ok) throw new Error("missing")
  return answer.text()
}

function Reader({ title, notices, onClose }: { title: string; notices: boolean; onClose(): void }) {
  const { data, isError } = useQuery({ queryKey: ["notices"], queryFn: readNotices, enabled: notices, staleTime: Number.POSITIVE_INFINITY })
  const text = notices ? data : licence
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdropClass} />
        <Dialog.Popup className={dialogClass("w-180")}>
          <Dialog.Title className={`${dialogTitleClass} shrink-0 border-b px-5 py-4`}>{title}</Dialog.Title>
          <div tabIndex={0} className="min-h-0 overflow-y-scroll py-5 pr-3 pl-5 font-mono text-meta outline-none select-text">
            {isError && "The licences couldn’t be read."}
            {/* Two megabytes, of which only what is in sight gets laid out. */}
            {text?.split(RULE).map((part, index) => (
              <pre key={index} className="border-b py-5 font-mono wrap-anywhere whitespace-pre-wrap [contain-intrinsic-size:auto_400px] [content-visibility:auto] first:pt-0 last:border-b-0 last:pb-0">
                {part.trim()}
              </pre>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
