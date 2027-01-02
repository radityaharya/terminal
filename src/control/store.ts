import { create } from "zustand"
import type { Line, Palette, Profile, Settings, Startup, SudoPrompt, SyncStatus, Theme, Update } from "@/ipc/bindings"
import type { PaneState } from "./events"
import { fileName, type Files, frontFile } from "./files"
import type { LayoutNode } from "./layout"
import type { Resizing } from "./widths"
import type { Attached } from "./zellij"

export type Pane = {
  id: string
  /** A file pane never has a program: it is "running" from the start, and its other fields are those of the file in front. */
  kind: "terminal" | "file"
  /** The Zellij session it is attached to. */
  zellij: Attached | null
  files: Files | null
  profile: string | null
  /** The command it was opened with. Never saved, so a restart can't run it again. */
  command: string[] | null
  /** The server it is on, by name. Null on this computer. */
  server: string | null
  /** That server's open connection, which everything done there besides the terminal goes through. */
  machine: string | null
  title: string
  cwd: string | null
  /** Where its profile led when the user last started it. */
  way: string | null
  state: PaneState
  /** Whether an ssh login was accepted since the last start. */
  connected: boolean
  /** Jump hosts that accepted the login so far. */
  hops: number
  exit: { code: number | null; signal: number | null } | null
  /** Why the program could not start. */
  error: string | null
  commandRunning: boolean
  /** What is typed at a prompt that can select text. */
  line: Line
  lastCode: number | null
  /** The last command failed and nothing was typed since. */
  justFailed: boolean
  /** The password sudo is waiting for. */
  sudo: SudoPrompt | null
  /** Rang, or finished a command, while nobody was looking. */
  attention: boolean
}

export type Ended = { pane: string; command: string | null; code: number | null }

export type Tab = {
  id: string
  name: string | null
  root: LayoutNode
  activePane: string
  maximized: string | null
}

/** The profile a connection came from and where that led then, to know the same server when it is connected again. */
export type Login = { profile: string | null; way: string | null }

/** Where Docker and the monitor stay, whatever pane is in use. */
export type Pin = Login & {
  machine: Machine
  /** Its connection is kept open. */
  kept: boolean
}

export type SettingsSection = "appearance" | "themes" | "terminal" | "profiles" | "shortcuts" | "ai" | "sync" | "about"
export type ToolId = "ai" | "docker" | "monitor" | "zellij"
export type SettingsPage = Extract<View, { type: "settings" }>
export type View = { type: "terminal" } | { type: "switcher" } | { type: "commands" } | { type: "files" } | { type: "settings"; section: SettingsSection; editing?: { profile: string; back: boolean }; /** The list of sections, which a phone shows before a section. */ index?: boolean }

export type Question = {
  title: string
  detail: string
  confirm: string
  /** A second thing to agree to, beside `confirm`. */
  other?: string
  /** A way to see more before deciding, which changes nothing. */
  look?: string
  /** `confirm` loses nothing. */
  plain?: boolean
  answer(accepted: boolean | "other" | "look"): void
}

export type Notice = {
  id: number
  text: string
  tone: "plain" | "error"
  /** It stays until what it tells of is over. */
  lasting?: boolean
  /** What a new attempt at makes it out of date. */
  about?: string
}

/** A newer release. `open` is its card, which otherwise waits as a button in the bar. */
export type Newer = Update & { step: "found" | "installing" | "ready"; share: number; open: boolean }

/** A theme being edited. The app shows it while its editor is open. */
/** `before` is the theme as it was opened, and null for a new one. */
export type Draft = { theme: Theme; before: Theme | null; dark: boolean; changed: boolean }

export type AppState = {
  loaded: boolean
  tabs: Tab[]
  activeTab: string | null
  panes: Record<string, Pane>
  settings: Settings
  sync: SyncStatus
  /** The theme that is built in. */
  defaultTheme: Theme
  /** Others that come with the app. */
  moreThemes: Theme[]
  draft: Draft | null
  home: string
  tabbyFound: boolean
  /** Whether programs run on this computer. On Android they only run on servers. */
  localShells: boolean
  systemDark: boolean
  zoom: number
  view: View
  /** The settings page that the search or the commands were opened on. It stays below them as it was. */
  behind: SettingsPage | null
  /** The tool open beside the terminal. */
  tool: ToolId | null
  toolExpanded: boolean
  /** The tool covers the terminal, which keeps its size behind it. */
  toolFull: boolean
  /** The last long command that ended in a terminal the tool covers. */
  ended: Ended | null
  /** Zellij was seen somewhere since the app started. Until then nothing of it is shown. */
  zellijFound: boolean
  pin: Pin | null
  /** Which login each server's connection came from. */
  logins: Record<string, Login>
  resizing: Resizing | null
  /** Docker items something is being done to, by `busyKey`. */
  dockerBusy: string[]
  /** The pane being searched. */
  finding: string | null
  /** Counts how often find was asked for, so that asking again takes the keyboard back to it. */
  findAsked: number
  /** What was last looked for, which find starts with again. */
  findText: string
  renaming: string | null
  question: Question | null
  notice: Notice | null
  update: Newer | null
  /** The last look for a newer release. */
  looked: { busy: boolean; at: number | null; error: string | null }
  /** Keys of a shortcut that is waiting for the next one. */
  pressed: string[] | null
  /** Settings are listening for a new shortcut, so shortcuts are off. */
  recording: boolean
}

export const initialState = (startup: Startup): Partial<AppState> => ({
  loaded: true,
  settings: startup.current.settings,
  defaultTheme: startup.defaultTheme,
  moreThemes: startup.moreThemes,
  home: startup.home,
  tabbyFound: startup.tabbyFound,
  localShells: startup.localShells,
  systemDark: startup.systemDark,
})

export const createAppStore = () =>
  create<AppState>()(() => ({
    loaded: false,
    tabs: [],
    activeTab: null,
    panes: {},
    settings: { profiles: [], themes: [], shortcuts: {}, ai: { baseUrl: "", model: "", efforts: {}, favourites: [] } } as unknown as Settings,
    sync: { on: false, address: "", syncing: false, lastSync: null, trouble: null, keys: false, picked: [], aiKey: false, leaving: 0 },
    defaultTheme: {} as Theme,
    moreThemes: [],
    draft: null,
    home: "",
    tabbyFound: false,
    localShells: true,
    systemDark: true,
    zoom: 0,
    view: { type: "terminal" },
    behind: null,
    tool: null,
    toolExpanded: false,
    toolFull: false,
    ended: null,
    zellijFound: false,
    pin: null,
    logins: {},
    resizing: null,
    dockerBusy: [],
    finding: null,
    findAsked: 0,
    findText: "",
    renaming: null,
    question: null,
    notice: null,
    update: null,
    looked: { busy: false, at: null, error: null },
    pressed: null,
    recording: false,
  }))

export type AppStore = ReturnType<typeof createAppStore>

/** The page of the settings in sight, also below the search. */
export const settingsPage = ({ view, behind }: Pick<AppState, "view" | "behind">): SettingsPage | null => (view.type === "settings" ? view : behind)

type LookState = Pick<AppState, "settings" | "systemDark" | "defaultTheme" | "draft" | "view" | "behind">

/** The draft, while its editor is on screen. Leaving the editor brings the chosen theme back. */
export const shownDraft = (state: Pick<AppState, "draft" | "view" | "behind">): Draft | null =>
  settingsPage(state)?.section === "themes" ? state.draft : null

export const isDark = (state: LookState) =>
  shownDraft(state)?.dark ?? (state.settings.appearance === "system" ? state.systemDark : state.settings.appearance === "dark")

export const themeOf = (state: LookState): Theme =>
  shownDraft(state)?.theme ?? state.settings.themes.find((theme) => theme.id === state.settings.theme) ?? state.defaultTheme

/** All there are to choose from. One that comes with the app is in the settings once it was chosen. */
export const themesOf = ({ settings: { themes }, defaultTheme, moreThemes }: Pick<AppState, "settings" | "defaultTheme" | "moreThemes">): Theme[] => [
  defaultTheme,
  ...moreThemes.filter((more) => !themes.some((theme) => theme.id === more.id)),
  ...themes,
]

export const paletteOf = (state: LookState): Palette => themeOf(state)[isDark(state) ? "dark" : "light"]

/** The settings with the theme's font, if it has one. */
export function settingsInUse(state: LookState): Settings {
  const { font } = themeOf(state)
  return font ? { ...state.settings, fontFamily: font.family, fontSize: font.size, fontWeight: font.weight, fontWeightBold: font.weightBold } : state.settings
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

/** Everything that decides what a profile runs or connects to, as text to compare. */
export function wayOf(settings: Settings, id: string | null): string | null {
  const targets = new Map<string, Profile["target"] | null>()
  const visit = (id: string) => {
    if (targets.has(id)) return
    const target = profileOf(settings, id)?.target ?? null
    targets.set(id, target)
    if (target?.type === "ssh") for (const jump of target.jumps) if (jump.type === "profile") visit(jump.id)
  }
  if (!profileOf(settings, id) || id === null) return null
  visit(id)
  // Rust and the settings view may put the fields in another order.
  return JSON.stringify([...targets], (_, value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value,
  )
}

/** A computer that Docker is used on. `id` is the connection to it, and null for this computer. */
export type Machine = { id: string | null; name: string }
export const HERE: Machine = { id: null, name: "this computer" }

/** The machine a pane is on. With a `problem` it can't be used, and no other one may take its place. */
export type Place = { machine: Machine; problem: string | null; state: PaneState }

export function placeOf({ panes }: Pick<AppState, "panes">, id: string | null | undefined): Place {
  const pane = panes[id ?? ""]
  if (!pane || pane.server === null) return { machine: HERE, problem: null, state: "running" }
  const { server: name, machine, state } = pane
  const problem =
    state === "ended" || (pane.kind === "file" && machine === null) ? `${name} isn’t connected.`
    : state !== "running" ? `${name} isn’t connected yet. Finish logging in from its terminal.`
    : machine === null ? `The connection to ${name} can’t be shared, so only its terminal works.`
    : null
  return { machine: { id: machine, name }, problem, state }
}

/** Where Docker and the monitor are. `step` is what would connect them, and `login` the pane it happens in, if that is open. */
export type ToolPlace = { machine: Machine; /** The same for every connection to one server. */ key: string; problem: string | null; step: "show" | "reconnect" | "open" | null; login: string | null }

const keyOf = ({ id }: Machine, login: Login | null | undefined) => (login?.profile ? JSON.stringify([login.profile, login.way]) : (id ?? "here"))

export function toolPlace({ pin, logins: known, panes, tabs, activeTab, settings }: Pick<AppState, "pin" | "logins" | "panes" | "tabs" | "activeTab" | "settings">): ToolPlace {
  if (!pin) {
    const id = tabs.find((tab) => tab.id === activeTab)?.activePane ?? null
    const { machine, problem, state } = placeOf({ panes }, id)
    const pane = panes[id ?? ""]
    // One that is logging in has no connection yet, but it is known where it leads.
    const key = keyOf(machine, machine === HERE ? null : (known[machine.id ?? ""] ?? pane))
    return { machine, key, problem, step: state === "ended" ? "reconnect" : null, login: id }
  }
  const profile = profileOf(settings, pin.profile)
  const same = profile !== undefined && wayOf(settings, profile.id) === pin.way
  const { id } = pin.machine
  const machine = same ? { id, name: profile.name } : pin.machine
  const key = keyOf(machine, pin)
  // Only a terminal holds a connection.
  const all = Object.values(panes).filter((pane) => pane.kind !== "file")
  if (id === null || pin.kept || all.some((pane) => pane.machine === id && pane.state === "running")) return { machine, key, problem: null, step: null, login: null }
  const closed = `The connection to ${machine.name} has closed.`
  if (!same) return { machine, key, problem: profile ? `${closed} Its profile was changed since it was pinned.` : closed, step: null, login: null }
  const logins = all.filter((pane) => pane.profile === pin.profile)
  const login = logins.find(({ state }) => state === "connecting") ?? logins.find(({ state }) => state !== "running")
  if (login?.state === "connecting") return { machine, key, problem: `${machine.name} isn’t connected yet. Finish logging in from its terminal.`, step: "show", login: login.id }
  return { machine, key, problem: closed, step: login ? "reconnect" : "open", login: login?.id ?? null }
}

/** Something is known by its name on one machine only. */
export const busyKey = (machine: string | null, id: string) => (machine === null ? id : `${machine} ${id}`)

export function paneTitle(pane: Pane, settings: Settings): string {
  if (pane.kind === "file") {
    const file = frontFile(pane.files)
    return file ? fileName(file.path) : "File"
  }
  // A session is known by its own name, whatever Zellij calls the window.
  if (pane.zellij) return pane.server === null ? pane.zellij.name : `${pane.zellij.name} on ${pane.server}`
  const profile = profileOf(settings, pane.profile)
  if (profile?.fixedTitle) return profile.name
  // A restored pane that hasn't started yet is known by its folder.
  return pane.title || profile?.name || pane.command?.[0].split("/").at(-1) || pane.cwd?.split("/").at(-1) || "Shell"
}

export const tabTitle = (tab: Tab, state: Pick<AppState, "panes" | "settings">): string => {
  const pane = state.panes[tab.activePane]
  return tab.name ?? (pane ? paneTitle(pane, state.settings) : "Shell")
}

/** The focused pane, if it is in sight, its last command just failed and there is an assistant to ask about it. */
export function paneToAskAbout({ tabs, activeTab, panes, settings, view, behind }: Pick<AppState, "tabs" | "activeTab" | "panes" | "settings" | "view" | "behind">): string | null {
  if (settingsPage({ view, behind })) return null
  const pane = panes[tabs.find((tab) => tab.id === activeTab)?.activePane ?? ""]
  return pane?.justFailed && pane.state === "running" && settings.ai.baseUrl !== "" ? pane.id : null
}
