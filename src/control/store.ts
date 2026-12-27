import { create } from "zustand"
import type { ColorScheme, Profile, Settings, Startup } from "@/ipc/bindings"
import type { PaneState } from "./events"
import type { LayoutNode } from "./layout"

export type Pane = {
  id: string
  profile: string | null
  /** The command it was opened with. Never saved, so a restart can't run it again. */
  command: string[] | null
  title: string
  cwd: string | null
  state: PaneState
  /** Whether an ssh login was accepted since the last start. */
  connected: boolean
  /** Jump hosts that accepted the login so far. */
  hops: number
  exit: { code: number | null; signal: number | null } | null
  /** Why the program could not start. */
  error: string | null
  commandRunning: boolean
  lastCode: number | null
  /** The last command failed and nothing was typed since. */
  justFailed: boolean
  /** Rang, or finished a command, while nobody was looking. */
  attention: boolean
}

export type Tab = {
  id: string
  name: string | null
  root: LayoutNode
  activePane: string
  maximized: string | null
}

export type SettingsSection = "appearance" | "terminal" | "profiles" | "shortcuts" | "ai"
export type ToolId = "ai" | "docker" | "monitor"
export type View = { type: "terminal" } | { type: "switcher" } | { type: "commands" } | { type: "settings"; section: SettingsSection }

export type Question = {
  title: string
  detail: string
  confirm: string
  /** It can’t be undone, so Cancel has the focus and Enter doesn’t confirm it. */
  safe?: boolean
  answer(accepted: boolean): void
}

export type Notice = { id: number; text: string; tone: "plain" | "error" }

export type AppState = {
  loaded: boolean
  tabs: Tab[]
  activeTab: string | null
  panes: Record<string, Pane>
  settings: Settings
  home: string
  tabbyFound: boolean
  systemDark: boolean
  zoom: number
  view: View
  /** The tool open beside the terminal. */
  tool: ToolId | null
  toolExpanded: boolean
  /** Docker items something is being done to, by id. */
  dockerBusy: string[]
  /** The pane being searched. */
  finding: string | null
  renaming: string | null
  question: Question | null
  notice: Notice | null
  /** Keys of a shortcut that is waiting for the next one. */
  pressed: string[] | null
  /** Settings are listening for a new shortcut, so shortcuts are off. */
  recording: boolean
}

export const initialState = (startup: Startup): Partial<AppState> => ({
  loaded: true,
  settings: startup.settings,
  home: startup.home,
  tabbyFound: startup.tabbyFound,
  systemDark: startup.systemDark,
})

export const createAppStore = () =>
  create<AppState>()(() => ({
    loaded: false,
    tabs: [],
    activeTab: null,
    panes: {},
    settings: { profiles: [], schemes: [], shortcuts: {}, ai: { baseUrl: "", model: "", efforts: {}, favourites: [] } } as unknown as Settings,
    home: "",
    tabbyFound: false,
    systemDark: true,
    zoom: 0,
    view: { type: "terminal" },
    tool: null,
    toolExpanded: false,
    dockerBusy: [],
    finding: null,
    renaming: null,
    question: null,
    notice: null,
    pressed: null,
    recording: false,
  }))

export type AppStore = ReturnType<typeof createAppStore>

export const isDark = (state: Pick<AppState, "settings" | "systemDark">) =>
  state.settings.appearance === "system" ? state.systemDark : state.settings.appearance === "dark"

export function schemeOf(state: Pick<AppState, "settings" | "systemDark">): ColorScheme {
  const { settings } = state
  const name = isDark(state) ? settings.darkScheme : settings.lightScheme
  return settings.schemes.find((scheme) => scheme.name === name) ?? settings.schemes[0]
}

export const profileOf = (settings: Settings, id: string | null): Profile | undefined =>
  id === null ? undefined : settings.profiles.find((profile) => profile.id === id)

/** Names of the servers on the way to a profile, nearest first. Rust builds the real route the same way. */
export function routeOf(settings: Settings, id: string | null): string[] {
  const names = new Map<string, string>()
  const visit = (profile: Profile | undefined, open: string[]) => {
    if (profile?.target.type !== "ssh" || open.includes(profile.id)) return
    for (const jump of profile.target.jumps) {
      if (jump.type === "address") {
        names.set(JSON.stringify(jump), jump.host)
        continue
      }
      const next = profileOf(settings, jump.id)
      visit(next, [...open, profile.id])
      names.set(jump.id, next?.name ?? "a deleted profile")
    }
  }
  visit(profileOf(settings, id), [])
  return [...names.values()]
}

export function paneTitle(pane: Pane, settings: Settings): string {
  const profile = profileOf(settings, pane.profile)
  if (profile?.fixedTitle) return profile.name
  // A restored pane that hasn't started yet is known by its folder.
  return pane.title || profile?.name || pane.command?.[0].split("/").at(-1) || pane.cwd?.split("/").at(-1) || "Shell"
}

export const tabTitle = (tab: Tab, state: Pick<AppState, "panes" | "settings">): string => {
  const pane = state.panes[tab.activePane]
  return tab.name ?? (pane ? paneTitle(pane, state.settings) : "Shell")
}

/** The focused pane, if its last command just failed and there is an assistant to ask about it. */
export function paneToAskAbout({ tabs, activeTab, panes, settings }: Pick<AppState, "tabs" | "activeTab" | "panes" | "settings">): string | null {
  const pane = panes[tabs.find((tab) => tab.id === activeTab)?.activePane ?? ""]
  return pane?.justFailed && pane.state === "running" && settings.ai.baseUrl !== "" ? pane.id : null
}
