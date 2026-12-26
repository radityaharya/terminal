import { AlertDialog } from "@base-ui/react/alert-dialog"
import { X } from "lucide-react"
import { type ComponentType, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { backdropClass, DialogBody, DialogFooter, dialogClass, dialogTitleClass } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { isDark, schemeOf } from "@/control/store"
import type { SettingsSection } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "./context"
import { KeyHintBar } from "./KeyHints"
import { Commands, Switcher } from "./Palette"
import { Panes } from "./Panes"
import { Sidebar } from "./Sidebar"
import { TopBar } from "./TopBar"

type SettingsProps = { section: SettingsSection }
let LoadedSettings: ComponentType<SettingsProps> | undefined
const loadSettings = async () => {
  LoadedSettings ??= (await import("./settings/SettingsView")).default
  return LoadedSettings
}
/** Settings stay out of the launch, but are there before anyone opens them. */
const SETTINGS_DELAY = 1000
const NOTICE_TIME = 6000

export function App() {
  const loaded = useApp((state) => state.loaded)
  const dark = useApp(isDark)
  const paper = useApp((state) => (state.loaded ? schemeOf(state).background : undefined))
  const view = useApp((state) => state.view)
  const sidebar = useApp((state) => state.settings.tabLayout === "left" && state.settings.sidebar)
  const tab = useApp((state) => state.tabs.find((other) => other.id === state.activeTab))

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light"
  }, [dark])

  useEffect(() => {
    if (!loaded) return
    const timer = setTimeout(() => void loadSettings().catch(() => {}), SETTINGS_DELAY)
    return () => clearTimeout(timer)
  }, [loaded])

  if (!loaded) return null
  return (
    <div className="flex h-full">
      {sidebar && <Sidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className={cn("flex min-h-0 flex-1 gap-2 px-2 pb-2", sidebar && "pl-0")}>
          <div
            // The sheet takes the terminal's own colour, so no edge shows around the text.
            style={view.type !== "settings" && tab ? { background: paper } : undefined}
            className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background"
          >
            {view.type === "settings" ? (
              <Settings section={view.section} />
            ) : tab ? (
              <Panes key={tab.id} tab={tab} />
            ) : (
              <Empty />
            )}
            <KeyHintBar />
          </div>
        </main>
      </div>
      {view.type === "switcher" && <Switcher />}
      {view.type === "commands" && <Commands />}
      <QuestionDialog />
      <NoticeBar />
    </div>
  )
}

/** Not React.lazy: it holds back what it reveals for 300 ms, even once the code is there. */
function Settings(props: SettingsProps) {
  const control = useControl()
  const [View, setView] = useState(() => LoadedSettings)
  useEffect(() => {
    if (View) return
    loadSettings().then(
      (loaded) => setView(() => loaded),
      () => control.notify("Settings couldn’t be loaded. Restart the app and try again.", "error"),
    )
  }, [View, control])
  return View ? <View {...props} /> : null
}

function Empty() {
  const control = useControl()
  const newTab = useKeys("newTab")
  const reopen = useKeys("reopenTab")
  return (
    <div className="m-auto flex flex-col items-center gap-4 p-5 text-center">
      <h1 className="font-display text-sub">No open tabs</h1>
      <div className="flex gap-2">
        <Button autoFocus title={newTab} onClick={() => control.openTab()}>
          New shell
        </Button>
        <Button variant="outline" onClick={() => control.openSwitcher()}>
          Open a server
        </Button>
      </div>
      {reopen && (
        <p className="flex items-center gap-2 text-caption text-muted-foreground">
          <Kbd keys={reopen} /> brings back the last tab
        </p>
      )}
    </div>
  )
}

function QuestionDialog() {
  const question = useApp((state) => state.question)
  if (!question) return null
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && question.answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={backdropClass} />
        <AlertDialog.Popup
          finalFocus={false}
          className={dialogClass("w-96")}
        >
          <DialogBody>
            <AlertDialog.Title className={dialogTitleClass}>{question.title}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-ui text-muted-foreground">{question.detail}</AlertDialog.Description>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => question.answer(false)}>
              Cancel
            </Button>
            <Button variant="destructive" autoFocus onClick={() => question.answer(true)}>
              {question.confirm}
            </Button>
          </DialogFooter>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

function NoticeBar() {
  const control = useControl()
  const notice = useApp((state) => state.notice)
  useEffect(() => {
    if (!notice || notice.tone === "error") return
    const timer = setTimeout(() => control.dismissNotice(), NOTICE_TIME)
    return () => clearTimeout(timer)
  }, [control, notice])
  if (!notice) return null
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className="fixed bottom-5 left-1/2 z-50 flex max-w-[min(560px,calc(100vw-40px))] -translate-x-1/2 animate-enter items-center gap-2 rounded-xl bg-card p-2 pl-4 text-ui shadow-float"
    >
      {notice.tone === "error" && <span className="size-2 shrink-0 rounded-full bg-peach" />}
      <span className="min-w-0 select-text wrap-break-word">{notice.text}</span>
      <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => control.dismissNotice()}>
        <X />
      </Button>
    </div>
  )
}
