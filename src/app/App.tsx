import { AlertDialog } from "@base-ui/react/alert-dialog"
import { CircleAlert, X } from "lucide-react"
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { backdropClass, DialogBody, DialogFooter, dialogClass, dialogTitleClass } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { isDark, type Notice, paletteOf, type Question, settingsPage, themeOf } from "@/control/store"
import { cn } from "@/lib/utils"
import { paint } from "@/theme/theme"
import { useApp, useControl, useKeys } from "./context"
import { EmptyState } from "./EmptyState"
import { KeyHintBar } from "./KeyHints"
import { TouchKeys } from "./TouchKeys"
import { loadable } from "./loadable"
import { placeOfNotice } from "./noticePlace"
import { Commands, Switcher } from "./Palette"
import { OpenFile } from "./files/OpenFile"
import { PhoneBar, useSideways } from "./PhoneBar"
import { Panes } from "./Panes"
import { Sidebar } from "./Sidebar"
import { keepFocus } from "./tabs"
import { preloadTools, ToolRail, ToolSheet } from "./tools/ToolRail"
import { TopBar } from "./TopBar"
import { UpdateCard } from "./Update"
import { keepTyping } from "./typing"

const Settings = loadable("Settings", () => import("./settings/SettingsView"))
/** Views outside the launch are there before anyone opens them. */
const PRELOAD_DELAY = 1000
const NOTICE_TIME = 6000
const NOTICE_WIDTH = 560

/** At either end of the page the web view hands the focus to the window, and one press lands on nothing. */
function wrapFocus(event: KeyboardEvent<HTMLElement>) {
  // Shift+Tab has no name in WebKitGTK, only a code.
  if (event.code !== "Tab" || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>("a[href], button, input, textarea, [tabindex]")].filter(
    (item) => item.tabIndex >= 0 && !item.matches(":disabled") && !item.closest("[inert]") && item.checkVisibility({ visibilityProperty: true }),
  )
  if (event.target !== (event.shiftKey ? all[0] : all.at(-1))) return
  event.preventDefault()
  ;(event.shiftKey ? all.at(-1) : all[0])?.focus()
}

export function App() {
  const control = useControl()
  const loaded = useApp((state) => state.loaded)
  const dark = useApp(isDark)
  const paper = useApp((state) => (state.loaded ? paletteOf(state).terminal.background : undefined))
  const theme = useApp(themeOf)
  const view = useApp((state) => state.view)
  const page = useApp(settingsPage)
  /** Android, where one row of chrome is all there is room for. */
  const phone = useApp((state) => !state.localShells)
  const sideways = useSideways()
  const sidebar = useApp((state) => state.settings.tabLayout === "left" && state.settings.sidebar && state.localShells)
  const toolOpen = useApp((state) => state.tool !== null)
  const toolFull = useApp((state) => state.toolFull)
  const tab = useApp((state) => state.tabs.find((other) => other.id === state.activeTab))

  // Before the frame is drawn, so page and terminal change together.
  useLayoutEffect(() => {
    if (loaded) paint(theme, dark)
  }, [loaded, theme, dark])

  useEffect(() => keepTyping(control), [control])

  // On the document, so that dialogs and menus, which are outside the app, know it too.
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-phone", phone)
  }, [phone])

  useEffect(() => {
    if (!loaded) return
    const timer = setTimeout(() => void Promise.all([Settings.preload(), preloadTools()]).catch(() => {}), PRELOAD_DELAY)
    return () => clearTimeout(timer)
  }, [loaded])

  if (!loaded) return null
  return (
    <div onKeyDown={wrapFocus} className="flex h-full">
      {sidebar && <Sidebar givesWay={toolOpen} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {phone ? !page && !(sideways && tab) && <PhoneBar /> : <TopBar />}
        <main className={cn("relative flex min-h-0 flex-1 gap-2 px-2 pb-2 [--edge:8px]", sidebar && (toolOpen ? "min-[1000px]:pl-0 min-[1000px]:[--edge:0px]" : "pl-0"), phone && "gap-0 p-0")}>
          <div
            inert={toolFull}
            // The sheet takes the terminal's own colour, so no edge shows around the text.
            style={!page && tab ? { background: paper } : undefined}
            className={cn("relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background", phone ? "border-t" : "rounded-xl border")}
          >
            {page ? (
              <Settings.View section={page.section} />
            ) : tab ? (
              <Panes key={tab.id} tab={tab} />
            ) : (
              <Empty />
            )}
            {!page && tab && <TouchKeys />}
            <KeyHintBar />
          </div>
          <ToolSheet />
          {!phone && <ToolRail />}
        </main>
      </div>
      {view.type === "switcher" && <Switcher />}
      {view.type === "commands" && <Commands />}
      {view.type === "files" && <OpenFile />}
      <QuestionDialog />
      <NoticeBar />
      <UpdateCard />
    </div>
  )
}

function Empty() {
  const control = useControl()
  const newTab = useKeys("newTab")
  const reopen = useKeys("reopenTab")
  const localShells = useApp((state) => state.localShells)
  return (
    <EmptyState
      large
      title="No open tabs"
      detail={
        reopen &&
        localShells && (
          <>
            <Kbd keys={reopen} className="mr-1" /> brings back the last tab
          </>
        )
      }
    >
      {localShells ? (
        <Button autoFocus title={newTab} onClick={() => control.openTab()}>
          New shell
        </Button>
      ) : (
        <Button variant="outline" onClick={() => control.openSettings("profiles")}>
          Add a server
        </Button>
      )}
      <Button variant={localShells ? "outline" : "default"} onClick={() => control.openSwitcher()}>
        Open a server
      </Button>
    </EmptyState>
  )
}

function QuestionDialog() {
  const question = useApp((state) => state.question)
  return question && <QuestionView question={question} />
}

function QuestionView({ question }: { question: Question }) {
  // Whoever was writing somewhere goes on there. Otherwise the terminal has the keyboard already.
  const [before] = useState(() => document.activeElement)
  // A tool that fills the window takes it in place of the terminal it covers.
  const finalFocus = () => (before instanceof HTMLElement && before !== document.body && before.isConnected && !before.closest(".terminal-host") ? before : (document.querySelector<HTMLElement>("[data-rest]") ?? false))
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && question.answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={backdropClass} />
        <AlertDialog.Popup
          finalFocus={finalFocus}
          className={dialogClass("w-96")}
        >
          <DialogBody>
            <AlertDialog.Title className={cn(dialogTitleClass, "wrap-anywhere")}>{question.title}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-ui wrap-anywhere text-muted-foreground">{question.detail}</AlertDialog.Description>
          </DialogBody>
          <DialogFooter>
            {/* A question can come up while someone types, so an Enter meant for the terminal must change nothing. */}
            <Button variant="outline" autoFocus onClick={() => question.answer(false)}>
              Cancel
            </Button>
            {question.look && (
              <Button variant="outline" onClick={() => question.answer("look")}>
                {question.look}
              </Button>
            )}
            {question.other && (
              <Button variant="destructive" onClick={() => question.answer("other")}>
                {question.other}
              </Button>
            )}
            <Button variant={question.plain ? "default" : "destructive"} onClick={() => question.answer(true)}>
              {question.confirm}
            </Button>
          </DialogFooter>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

function NoticeBar() {
  const notice = useApp((state) => state.notice)
  return notice && <NoticeView notice={notice} />
}

function NoticeView({ notice }: { notice: Notice }) {
  const control = useControl()
  /** It stays while someone points at it or has the keyboard in it. */
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  /** An error that had its time over the terminal waits at the foot of the tool rail, where nothing is. */
  const [folded, setFolded] = useState<number | null>(null)
  const [openedByKeys, setOpenedByKeys] = useState(false)
  const isFolded = folded === notice.id
  useEffect(() => {
    if (isFolded || pointed || focused || notice.lasting) return
    const pass = () => {
      if (notice.tone !== "error") return control.dismissNotice()
      setFolded(notice.id)
      // Another notice must not take the keyboard.
      setOpenedByKeys(false)
    }
    const timer = setTimeout(pass, NOTICE_TIME)
    return () => clearTimeout(timer)
  }, [control, notice, isFolded, pointed, focused])
  const bar = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<ReturnType<typeof placeOfNotice>>(null)
  useLayoutEffect(() => {
    if (isFolded) return
    let frame = 0
    const update = () => {
      frame = 0
      if (!bar.current) return
      const { offsetHeight } = bar.current
      setPlace((last) => {
        const next = placeOfNotice(offsetHeight, control.focusedPane(), last?.top)
        return next?.top === last?.top && next?.left === last?.left && next?.width === last?.width ? last : next
      })
    }
    const queue = () => {
      frame ||= requestAnimationFrame(update)
    }
    update()
    const sizes = new ResizeObserver(queue)
    if (bar.current) sizes.observe(bar.current)
    const main = document.querySelector("main")
    if (main?.firstElementChild) sizes.observe(main.firstElementChild)
    // The cursor moves by the style of the terminal's input.
    const changes = new MutationObserver(queue)
    if (main) changes.observe(main, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] })
    document.addEventListener("focusin", queue)
    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      changes.disconnect()
      document.removeEventListener("focusin", queue)
    }
  }, [control, notice, isFolded])
  if (isFolded) {
    const unfold = ({ currentTarget }: { currentTarget: Element }) => {
      setOpenedByKeys(document.activeElement === currentTarget)
      setFolded(null)
    }
    return (
      <Button variant="outline" size="icon" aria-label={`Show again: ${notice.text}`} title={notice.text} onMouseDown={keepFocus} onClick={unfold} className="fixed right-2 bottom-2">
        <CircleAlert className="text-destructive-text" />
      </Button>
    )
  }
  const dismiss = ({ currentTarget }: { currentTarget: Element }) => {
    const at = document.activeElement
    const pane = control.focusedPane()
    if (pane && (at === currentTarget || at === document.body)) control.focusPane(pane)
    control.dismissNotice()
  }
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      onPointerEnter={() => setPointed(true)}
      onPointerLeave={() => setPointed(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      ref={bar}
      style={place ? { top: place.top, left: place.left, maxWidth: Math.min(place.width, NOTICE_WIDTH) } : undefined}
      className="fixed z-50 flex w-max -translate-x-1/2 animate-enter items-start gap-2 rounded-xl bg-card py-1 pr-1 pl-4 text-ui shadow-float"
    >
      {notice.tone === "error" && <span className="mt-3 size-2 shrink-0 rounded-full bg-peach" />}
      <span className="max-h-40 min-w-0 overflow-y-auto py-1.5 select-text wrap-anywhere">{notice.text}</span>
      <Button variant="ghost" size="icon" autoFocus={openedByKeys} aria-label="Dismiss" title="Dismiss" onMouseDown={keepFocus} onClick={dismiss}>
        <X />
      </Button>
    </div>
  )
}
