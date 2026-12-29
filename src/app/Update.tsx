import { Download, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { type Newer, settingsPage } from "@/control/store"
import { useApp, useControl } from "./context"
import { keepFocus } from "./tabs"

export const percent = ({ share }: Newer) => `${Math.round(share * 100)}%`

/** The page “About” has all of this itself. */
const useShown = () => useApp((state) => (settingsPage(state)?.section === "about" ? null : state.update))

/** Stands for the card while that is put away. */
export function UpdateButton() {
  const control = useControl()
  const update = useShown()
  if (!update || update.open) return null
  const ready = update.step === "ready"
  return (
    <Button variant="ghost" size="row" title={ready ? `Restart to use Terminal ${update.version}` : `Terminal ${update.version} is available`} onClick={() => control.showUpdate(true)}>
      {ready ? <RotateCw /> : <Download />}
      {ready ? "Restart" : update.step === "installing" ? percent(update) : "Update"}
    </Button>
  )
}

/** It comes up by itself, so it leaves the keyboard where it is. */
export function UpdateCard() {
  const control = useControl()
  const update = useShown()
  const restores = useApp((state) => state.settings.restoreTabs)
  if (!update?.open) return null
  const { step, version, installable, page } = update
  const detail = {
    found: installable ? "You can go on working while it installs." : "Download it from the release page.",
    installing: update.share < 1 ? `Downloading, ${percent(update)}` : "Installing…",
    ready: restores ? "Restart to use it. Your tabs open again, but programs running in them stop." : "Restart to use it. Programs running in your tabs stop.",
  }[step]
  const look = () => void control.openLink(page).then((result) => control.report(result))
  return (
    <section aria-label="Update" onMouseDown={keepFocus} className="fixed right-14 bottom-5 z-40 flex w-88 max-w-[calc(100vw-72px)] animate-enter flex-col gap-4 rounded-2xl bg-card p-5 shadow-float">
      <div role="status">
        <h2 className="font-display text-sub">{step === "ready" ? `Terminal ${version} is installed` : `Terminal ${version} is available`}</h2>
        <p className="mt-1 text-ui text-muted-foreground">{detail}</p>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {step !== "ready" && installable && (
          <Button variant="ghost" className="mr-auto -ml-4" onClick={look}>
            What’s new
          </Button>
        )}
        <Button variant="outline" onClick={() => control.showUpdate(false)}>
          {step === "installing" ? "Hide" : "Later"}
        </Button>
        {step === "found" && (
          <Button onClick={installable ? () => void control.installUpdate().then((result) => control.report(result)) : look}>{installable ? "Install" : "Open page"}</Button>
        )}
        {step === "ready" && <Button onClick={() => void control.quit(true).then((result) => control.report(result))}>Restart</Button>}
      </div>
    </section>
  )
}
