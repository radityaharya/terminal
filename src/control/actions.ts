import { getCurrentWindow } from "@tauri-apps/api/window"
import type { Direction, Settings } from "@/ipc/bindings"
import { DEFAULT_THEME } from "@/theme/theme"
import type { Control } from "./control"
import { isDivided, paneIds, tabsBeside } from "./layout"
import type { Result } from "./result"
import { type AppState, toolPlace, type View } from "./store"

/** False means the key press should go to the program instead. */
type Outcome = Result<unknown> | Promise<Result<unknown>> | void | false

export type Action = {
  label: string
  group: "Tabs" | "Panes" | "Terminal" | "Typing" | "App"
  keys: string[]
  /** `giveKey` hands the pressed key to the program after all, also later. There is none without a key. */
  run(control: Control, giveKey?: () => void): Outcome
}

const pane =
  (run: (control: Control, pane: string, giveKey?: () => void) => Outcome) =>
  (control: Control, giveKey?: () => void): Outcome => {
    const focused = control.focusedPane()
    return focused ? run(control, focused, giveKey) : undefined
  }

/** For a terminal only. In a file pane the key belongs to what shows the file. */
const terminal = (run: (control: Control, pane: string, giveKey?: () => void) => Outcome) =>
  pane((control, id, giveKey) => (control.store.getState().panes[id]?.kind === "file" ? false : run(control, id, giveKey)))

const activeTab = (control: Control) => control.store.getState().activeTab

const tab =
  (run: (control: Control, tab: string) => Outcome) =>
  (control: Control): Outcome => {
    const active = activeTab(control)
    return active ? run(control, active) : undefined
  }

const moveTab = (step: number) =>
  tab((control, id) => {
    const index = control.store.getState().tabs.findIndex((other) => other.id === id)
    return control.moveTab(id, index + step)
  })

const tabNumber = (index: number): Action => ({
  label: `Go to tab ${index + 1}`,
  group: "Tabs",
  keys: [`Alt+${(index + 1) % 10}`],
  run: (control) => {
    const target = control.store.getState().tabs[index]
    return target && control.focusTab(target.id)
  },
})

/** The keys that open a view close it again. */
const toggleView = (type: View["type"], open: (control: Control) => void) => (control: Control) =>
  control.store.getState().view.type !== type ? open(control) : type === "settings" ? control.showTerminal() : control.closeSearch()

const type = (text: string) => terminal((control, id) => control.sendText(id, text))

/** Zellij has its own use for what these send, so an attached session gets the key itself. */
const word = (text: string) => terminal((control, id) => (control.store.getState().panes[id]?.zellij ? false : control.sendText(id, text)))

export const ACTIONS = {
  newTab: { label: "New tab", group: "Tabs", keys: ["Ctrl+Shift+T"], run: (control) => control.openShell() },
  closeTab: { label: "Close tab", group: "Tabs", keys: ["Ctrl+Shift+W"], run: tab((control, id) => control.closeTab(id)) },
  closeOtherTabs: { label: "Close the other tabs", group: "Tabs", keys: [], run: (control) => control.closeTabs("others") },
  closeTabsLeft: { label: "Close all tabs to the left", group: "Tabs", keys: [], run: (control) => control.closeTabs("left") },
  closeTabsRight: { label: "Close all tabs to the right", group: "Tabs", keys: [], run: (control) => control.closeTabs("right") },
  closeAllTabs: { label: "Close all tabs", group: "Tabs", keys: [], run: (control) => control.closeTabs("all") },
  duplicateTab: { label: "Duplicate tab", group: "Tabs", keys: [], run: tab((control, id) => control.duplicateTab(id)) },
  reopenTab: { label: "Reopen closed tab or pane", group: "Tabs", keys: ["Ctrl+Shift+Z"], run: (control) => control.reopenTab() },
  renameTab: { label: "Rename tab", group: "Tabs", keys: ["Ctrl+Shift+R"], run: tab((control, id) => control.startRenaming(id)) },
  nextTab: { label: "Next tab", group: "Tabs", keys: ["Ctrl+Tab", "Ctrl+Shift+Right"], run: (control) => control.cycleTab(1) },
  previousTab: { label: "Previous tab", group: "Tabs", keys: ["Ctrl+Shift+Tab", "Ctrl+Shift+Left"], run: (control) => control.cycleTab(-1) },
  lastTab: { label: "Go to the last used tab", group: "Tabs", keys: ["Ctrl+Shift+L"], run: (control) => control.focusLastTab() },
  moveTabLeft: { label: "Move tab left", group: "Tabs", keys: ["Ctrl+Shift+PageUp"], run: moveTab(-1) },
  moveTabRight: { label: "Move tab right", group: "Tabs", keys: ["Ctrl+Shift+PageDown"], run: moveTab(1) },
  tab1: tabNumber(0),
  tab2: tabNumber(1),
  tab3: tabNumber(2),
  tab4: tabNumber(3),
  tab5: tabNumber(4),
  tab6: tabNumber(5),
  tab7: tabNumber(6),
  tab8: tabNumber(7),
  tab9: tabNumber(8),
  tab10: tabNumber(9),
  splitRight: { label: "Split right", group: "Panes", keys: ["Ctrl+Shift+S"], run: pane((control, id) => control.splitPane(id, "row")) },
  splitDown: { label: "Split down", group: "Panes", keys: ["Ctrl+Shift+D"], run: pane((control, id) => control.splitPane(id, "column")) },
  closePane: { label: "Close pane", group: "Panes", keys: [], run: pane((control, id) => control.closePane(id)) },
  movePaneToTab: { label: "Move pane to a new tab", group: "Panes", keys: [], run: pane((control, id) => control.movePaneToTab(id)) },
  maximizePane: { label: "Maximise or restore pane", group: "Panes", keys: ["Ctrl+Alt+Enter"], run: pane((control, id) => control.toggleMaximized(id)) },
  focusLeft: { label: "Focus pane on the left", group: "Panes", keys: ["Ctrl+Alt+Left"], run: pane((control, id) => control.focusNeighbour(id, "left")) },
  focusRight: { label: "Focus pane on the right", group: "Panes", keys: ["Ctrl+Alt+Right"], run: pane((control, id) => control.focusNeighbour(id, "right")) },
  focusUp: { label: "Focus pane above", group: "Panes", keys: ["Ctrl+Alt+Up"], run: pane((control, id) => control.focusNeighbour(id, "up")) },
  focusDown: { label: "Focus pane below", group: "Panes", keys: ["Ctrl+Alt+Down"], run: pane((control, id) => control.focusNeighbour(id, "down")) },
  focusNextPane: { label: "Focus next pane", group: "Panes", keys: [], run: (control) => control.cyclePane(1) },
  focusPreviousPane: { label: "Focus previous pane", group: "Panes", keys: [], run: (control) => control.cyclePane(-1) },
  widenPane: { label: "Make pane wider", group: "Panes", keys: ["Ctrl+Alt+Shift+Right"], run: pane((control, id) => control.resizePane(id, "row", 1)) },
  narrowPane: { label: "Make pane narrower", group: "Panes", keys: ["Ctrl+Alt+Shift+Left"], run: pane((control, id) => control.resizePane(id, "row", -1)) },
  heightenPane: { label: "Make pane taller", group: "Panes", keys: ["Ctrl+Alt+Shift+Down"], run: pane((control, id) => control.resizePane(id, "column", 1)) },
  shortenPane: { label: "Make pane shorter", group: "Panes", keys: ["Ctrl+Alt+Shift+Up"], run: pane((control, id) => control.resizePane(id, "column", -1)) },
  restartPane: { label: "Reconnect or restart pane", group: "Panes", keys: [], run: terminal((control, id) => control.restartPane(id)) },
  find: { label: "Find", group: "Terminal", keys: ["Ctrl+Shift+F"], run: pane((control, id) => control.openFind(id)) },
  copy: { label: "Copy", group: "Terminal", keys: ["Ctrl+Shift+C"], run: terminal((control, id) => control.copySelection(id)) },
  copyOrInterrupt: {
    label: "Copy, or interrupt when nothing is selected",
    group: "Terminal",
    keys: [],
    run: terminal((control, id) => control.hasSelection(id) && control.copySelection(id, { clear: true })),
  },
  paste: { label: "Paste", group: "Terminal", keys: ["Ctrl+Shift+V"], run: terminal((control, id) => control.paste(id)) },
  pasteOrGiveKey: {
    label: "Paste, or send the key to the program",
    group: "Terminal",
    keys: ["Ctrl+V"],
    run: terminal((control, id, giveKey) => control.pasteOrGiveKey(id, giveKey)),
  },
  selectAll: { label: "Select all", group: "Terminal", keys: ["Ctrl+Shift+A"], run: terminal((control, id) => control.selectAll(id)) },
  clear: { label: "Clear", group: "Terminal", keys: [], run: terminal((control, id) => control.clear(id)) },
  zoomIn: { label: "Zoom in", group: "Terminal", keys: ["Ctrl+=", "Ctrl+Shift+="], run: (control) => control.zoom(1) },
  zoomOut: { label: "Zoom out", group: "Terminal", keys: ["Ctrl+-", "Ctrl+Shift+-"], run: (control) => control.zoom(-1) },
  resetZoom: { label: "Reset zoom", group: "Terminal", keys: ["Ctrl+0"], run: (control) => control.zoom("reset") },
  scrollToTop: { label: "Scroll to top", group: "Terminal", keys: ["Shift+Home"], run: terminal((control, id) => control.scroll(id, "top")) },
  scrollToBottom: { label: "Scroll to bottom", group: "Terminal", keys: ["Shift+End"], run: terminal((control, id) => control.scroll(id, "bottom")) },
  scrollPageUp: { label: "Scroll one page up", group: "Terminal", keys: ["Shift+PageUp"], run: terminal((control, id) => control.scroll(id, { pages: -1 })) },
  scrollPageDown: { label: "Scroll one page down", group: "Terminal", keys: ["Shift+PageDown"], run: terminal((control, id) => control.scroll(id, { pages: 1 })) },
  scrollUp: { label: "Scroll one line up", group: "Terminal", keys: ["Ctrl+Shift+Up"], run: terminal((control, id) => control.scroll(id, { lines: -1 })) },
  scrollDown: { label: "Scroll one line down", group: "Terminal", keys: ["Ctrl+Shift+Down"], run: terminal((control, id) => control.scroll(id, { lines: 1 })) },
  previousWord: { label: "Move one word left", group: "Typing", keys: ["Ctrl+Left"], run: word("\x1bb") },
  nextWord: { label: "Move one word right", group: "Typing", keys: ["Ctrl+Right"], run: word("\x1bf") },
  deletePreviousWord: { label: "Delete previous word", group: "Typing", keys: ["Ctrl+Backspace"], run: word("\x17") },
  deleteNextWord: { label: "Delete next word", group: "Typing", keys: ["Ctrl+Delete"], run: word("\x1bd") },
  deleteLine: { label: "Delete the line", group: "Typing", keys: [], run: type("\x05\x15") },
  openSwitcher: { label: "Search tabs and servers", group: "App", keys: ["Ctrl+Shift+E"], run: toggleView("switcher", (control) => control.openSwitcher()) },
  openCommands: { label: "Show all commands", group: "App", keys: ["Ctrl+Shift+P"], run: toggleView("commands", (control) => control.openCommands()) },
  findFile: { label: "Open a file", group: "App", keys: ["Ctrl+Shift+G"], run: toggleView("files", (control) => control.openFileList()) },
  toggleAi: { label: "Open or close the AI sidebar", group: "App", keys: ["Ctrl+Shift+I"], run: (control) => control.toggleTool("ai") },
  stopAgent: {
    label: "Stop the agent",
    group: "App",
    keys: ["Ctrl+Shift+X"],
    // While none is working the key is the program's.
    run: (control) => (control.agent?.running() ? control.stopAgent() : false),
  },
  toggleDocker: { label: "Open or close Docker", group: "App", keys: ["Ctrl+Shift+O"], run: (control) => control.toggleTool("docker") },
  toggleMonitor: { label: "Open or close the monitor", group: "App", keys: ["Ctrl+Shift+M"], run: (control) => control.toggleTool("monitor") },
  toggleZellij: { label: "Open or close Zellij", group: "App", keys: ["Ctrl+Shift+K"], run: (control) => control.store.getState().zellijFound && void control.toggleTool("zellij") },
  askWhy: { label: "Ask why the last command failed", group: "App", keys: [], run: pane((control, id) => control.askWhy(id)) },
  toggleToolSize: { label: "Expand or shrink the open tool", group: "App", keys: [], run: (control) => control.toggleToolSize() },
  toggleToolFull: { label: "Fill the window with the tool, or go back", group: "App", keys: [], run: (control) => control.toggleToolFull() },
  togglePin: { label: "Pin or unpin Docker and the monitor", group: "App", keys: [], run: (control) => control.togglePin() },
  toggleSidebar: { label: "Show or hide the sidebar", group: "App", keys: [], run: (control) => control.toggleSidebar() },
  toggleTabLayout: { label: "Move tabs to the top or left", group: "App", keys: [], run: (control) => control.toggleTabLayout() },
  openSettings: { label: "Settings", group: "App", keys: ["Ctrl+,"], run: toggleView("settings", (control) => control.openSettings()) },
  checkUpdates: { label: "Check for updates", group: "App", keys: [], run: (control) => (control.openSettings("about"), void control.checkUpdates(true)) },
  openAbout: { label: "About Terminal", group: "App", keys: [], run: (control) => control.openSettings("about") },
  editTheme: { label: "Edit the theme", group: "App", keys: [], run: (control) => control.editTheme(control.store.getState().settings.theme) },
  importTheme: { label: "Import a theme", group: "App", keys: [], run: (control) => control.importTheme() },
  restoreTheme: { label: "Go back to the built-in theme", group: "App", keys: [], run: (control) => control.chooseTheme(DEFAULT_THEME) },
  toggleFullscreen: {
    label: "Full screen",
    group: "App",
    keys: ["F11"],
    run: () => {
      const window = getCurrentWindow()
      void window.isFullscreen().then((on) => window.setFullscreen(!on))
    },
  },
} satisfies Record<string, Action>

export type ActionId = keyof typeof ACTIONS

/** Second keys offered when the user picks a first key of their own in settings. */
export const TWO_STEP_KEYS: Partial<Record<ActionId, string>> = {
  newTab: "C",
  renameTab: ",",
  nextTab: "N",
  previousTab: "P",
  lastTab: "L",
  tab1: "1",
  tab2: "2",
  tab3: "3",
  tab4: "4",
  tab5: "5",
  tab6: "6",
  tab7: "7",
  tab8: "8",
  tab9: "9",
  splitRight: "Shift+\\",
  splitDown: "-",
  closePane: "X",
  maximizePane: "Z",
  focusLeft: "Left",
  focusRight: "Right",
  focusUp: "Up",
  focusDown: "Down",
  find: "/",
  openSwitcher: "S",
  toggleSidebar: "B",
  toggleAi: "A",
  toggleDocker: "D",
  toggleMonitor: "M",
}
export const ACTION_IDS = Object.keys(ACTIONS) as ActionId[]

/** These only mean something as a key, so no list offers them. */
export const KEY_ONLY: ActionId[] = ["copyOrInterrupt", "pasteOrGiveKey"]

const TERMINAL_ONLY: ActionId[] = ["restartPane", "copy", "paste", "selectAll", "clear", "scrollToTop", "scrollToBottom", "scrollPageUp", "scrollPageDown", "scrollUp", "scrollDown", "previousWord", "nextWord", "deletePreviousWord", "deleteNextWord", "deleteLine"]

/** Whether a list should offer it now. Tabs by number are in the search, under their names. */
export function isUseful(id: ActionId, state: AppState): boolean {
  const { tabs, activeTab, panes, tool, settings, pin } = state
  if (KEY_ONLY.includes(id) || /^tab\d+$/.test(id)) return false
  const tab = tabs.find((other) => other.id === activeTab)
  if (TERMINAL_ONLY.includes(id) && panes[tab?.activePane ?? ""]?.kind === "file") return false
  if (["nextTab", "previousTab", "lastTab", "moveTabLeft", "moveTabRight", "closeOtherTabs", "closeTabsLeft", "closeTabsRight", "closeAllTabs"].includes(id)) return tabs.length > 1
  if (id === "duplicateTab") return tab !== undefined && paneIds(tab.root).some((pane) => panes[pane]?.kind === "terminal")
  if (id === "maximizePane" || id === "movePaneToTab" || /^focus|(en|row)Pane$/.test(id)) return tab?.root.type === "split"
  if (id === "restartPane") return tab !== undefined && panes[tab.activePane]?.state === "ended"
  if (id === "toggleToolSize" || id === "toggleToolFull") return tool !== null
  if (id === "toggleZellij") return state.zellijFound
  if (id === "togglePin") return pin !== null || ((tool === "docker" || tool === "monitor") && toolPlace(state).problem === null)
  return id !== "toggleSidebar" || settings.tabLayout === "left"
}

const RESIZES: Partial<Record<ActionId, Direction>> = { widenPane: "row", narrowPane: "row", heightenPane: "column", shortenPane: "column" }

/** Why an action that a list offers would do nothing now. */
export function reasonAgainst(id: ActionId, { tabs, activeTab, zoom, settings }: AppState): string | undefined {
  const at = tabs.findIndex((tab) => tab.id === activeTab)
  const tab = tabs[at]
  if (id === "moveTabLeft" && at === 0) return "This is already the first tab."
  if (id === "moveTabRight" && at === tabs.length - 1) return "This is already the last tab."
  if (id === "closeTabsLeft" && tabsBeside(tabs, "left", activeTab).length === 0) return "No tab is to the left of this one."
  if (id === "closeTabsRight" && tabsBeside(tabs, "right", activeTab).length === 0) return "No tab is to the right of this one."
  if (id === "resetZoom" && zoom === 0) return "The text is at its normal size."
  if (id === "restoreTheme" && settings.theme === DEFAULT_THEME) return "The built-in theme is already in use."
  const direction = RESIZES[id]
  // A divider moves the pane only when the pane is on one side of it.
  if (direction && tab && !isDivided(tab.root, tab.activePane, direction))
    return direction === "row" ? "No pane is beside this one." : "No pane is above or below this one."
}

/** Newer than many settings files, so they leave a key alone that is in use there. */
const NEWER: ActionId[] = ["pasteOrGiveKey", "lastTab", "toggleZellij", "findFile"]

export function keysOf(id: ActionId, settings: Settings): string[] {
  const own = settings.shortcuts[id]
  if (own || !NEWER.includes(id)) return own ?? ACTIONS[id].keys
  const used = Object.values(settings.shortcuts).flat()
  return ACTIONS[id].keys.filter((keys) => !used.some((other) => other === keys || other.startsWith(`${keys} `)))
}

/** Runs an action. Returns false when the key press belongs to the program. */
export function runAction(control: Control, id: ActionId, giveKey?: () => void): boolean {
  const outcome = (ACTIONS[id] as Action).run(control, giveKey)
  if (outcome === false) return false
  if (outcome) void Promise.resolve(outcome).then((result) => control.report(result))
  return true
}
