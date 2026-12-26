import { AlertDialog } from "@base-ui/react/alert-dialog"
import { cn } from "cn"
import { X } from "lucide-react"
import { lazy, Suspense, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { isDark } from "@/control/store"
import { useApp, useControl, useKeys } from "./context"
import { KeyHintBar } from "./KeyHints"
import { Commands, Switcher } from "./Palette"
import { Panes } from "./Panes"
import { Sidebar } from "./Sidebar"
import { TopBar } from "./TopBar"

const SettingsView = lazy(() => import("./settings/SettingsView"))
const NOTICE_TIME = 6000

export function App() {
  const loaded = useApp((state) => state.loaded)
  const dark = useApp(isDark)
  const view = useApp((state) => state.view)
  const sidebar = useApp((state) => state.settings.tabLayout === "left" && state.settings.sidebar)
  const tab = useApp((state) => state.tabs.find((other) => other.id === state.activeTab))

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light"
  }, [dark])

  if (!loaded) return null
  return (
    <div className="flex h-full">
      {sidebar && <Sidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className={cn("flex min-h-0 flex-1 gap-2 px-2 pb-2", sidebar && "pl-0")}>
          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
            {view.type === "settings" ? (
              <Suspense>
                <SettingsView section={view.section} />
              </Suspense>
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

function Empty() {
  const control = useControl()
  const newTab = useKeys("newTab")
  const reopen = useKeys("reopenTab")
  return (
    <div className="m-auto flex flex-col items-center gap-4 p-6 text-center">
      <h1 className="font-display text-sub font-bold tracking-tight">No open tabs</h1>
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
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-scrim" />
        <AlertDialog.Popup
          finalFocus={false}
          className="fixed top-1/2 left-1/2 z-50 w-96 max-w-[calc(100vw-1.5rem)] -translate-1/2 animate-enter rounded-2xl bg-card p-5 shadow-float outline-none"
        >
          <AlertDialog.Title className="font-display text-sub font-bold tracking-tight">{question.title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-ui text-muted-foreground">{question.detail}</AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" onClick={() => question.answer(false)}>
              Cancel
            </Button>
            <Button variant="destructive" autoFocus onClick={() => question.answer(true)}>
              {question.confirm}
            </Button>
          </div>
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
      className="fixed bottom-5 left-1/2 z-50 flex max-w-[min(34rem,calc(100vw-1.5rem))] -translate-x-1/2 animate-enter items-center gap-2.5 rounded-lg bg-card py-1.5 pr-1.5 pl-3.5 text-label shadow-float"
    >
      {notice.tone === "error" && <span className="size-[7px] shrink-0 rounded-full bg-peach" />}
      <span className="min-w-0 select-text wrap-break-word">{notice.text}</span>
      <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => control.dismissNotice()}>
        <X />
      </Button>
    </div>
  )
}
