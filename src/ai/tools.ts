import { isAddress } from "@/app/profiles"
import { ACTION_IDS, ACTIONS, type Action, type ActionId, keysOf, runAction } from "@/control/actions"
import type { Control } from "@/control/control"
import { done, failed, type Result } from "@/control/result"
import { type Machine, profileOf, themeOf } from "@/control/store"
import type { DockerAction, DockerKind, Profile, Settings, Stamp } from "@/ipc/bindings"

export type Arguments = Record<string, unknown>

export type ToolContext = {
  control: Control
  /** Aborted when the user presses Stop. */
  signal: AbortSignal
  /** What the named pane was when the action was asked for, where the tool types. */
  stamp?: Stamp | null
  /** Where the tool acts, settled before the question shows. */
  machine: Machine
}

export type Tool = {
  description: string
  parameters: Record<string, object>
  required?: string[]
  /** It types into a pane, so a yes only counts while the same program is waiting there. */
  types?: true
  /** It acts on the machine of the pane it names, or of the pane in use. */
  onMachine?: true
  /** Whether it needs the user's yes in ask-first mode. Only looking at the pane in use doesn't. */
  asks(args: Arguments, workingPane: string | null): boolean
  /** What it does, for the user. `where` is the name of the pane it names, or of the machine it acts on. */
  label(args: Arguments, where: string): string
  /** The exact command, text or change, shown under the label. */
  detail?(args: Arguments, control: Control): string
  run(context: ToolContext, args: Arguments): Result<unknown> | Promise<Result<unknown>>
}

const text = (description: string) => ({ type: "string", description })
const integer = (description: string) => ({ type: "integer", description })
const flag = (description: string) => ({ type: "boolean", description })
const oneOf = (values: readonly string[], description: string) => ({ type: "string", enum: values, description })
const pane = text("The pane's id, such as pane-3")
const machinePane = text("A pane on the machine that is meant: its server for an SSH pane, this computer for a local one. Default: the pane in use")
const tab = text("The tab's id, such as tab-2")

const DEFAULT_WAIT = 30
const MAX_WAIT = 300
/** Without shell integration nothing says when a command ends, so its output has to stay still this long. */
const STILL = 1500
const START_TIME = 700
const READ_LINES = 400

const string = (value: unknown) => (typeof value === "string" ? value : "")
const always = () => true
/** The user knows these by name. An id that leads nowhere shows as it is. */
const profileName = (control: Control, id: string) => profileOf(control.store.getState().settings, id)?.name ?? id
const themeName = (control: Control, id: string) => control.listThemes().find((theme) => theme.id === id)?.name ?? id

/** Settings the model may change. Profiles have their own tools, and its own connection is off limits. */
const CHOICES: Partial<Record<keyof Settings, readonly string[]>> = {
  appearance: ["system", "light", "dark"],
  cursorStyle: ["bar", "block", "underline"],
  rightClick: ["paste", "menu"],
  tabLayout: ["top", "left"],
}
const CHANGEABLE = [
  "appearance", "fontFamily", "fontSize", "fontWeight", "fontWeightBold", "linePadding",
  "ligatures", "minimumContrast", "cursorStyle", "cursorBlink", "copyOnSelect", "rightClick", "scrollbackLines",
  "restoreTabs", "tabLayout", "sidebar",
] as const satisfies (keyof Settings)[]

function checkedSettings(changes: Arguments, settings: Settings, themeFont: boolean): Result<Partial<Settings>> {
  for (const [key, value] of Object.entries(changes)) {
    if (!(CHANGEABLE as readonly string[]).includes(key)) return failed("invalid", `“${key}” can’t be changed here.`)
    const name = key as (typeof CHANGEABLE)[number]
    if (typeof value !== typeof settings[name]) return failed("invalid", `“${key}” must be a ${typeof settings[name]}.`)
    if (CHOICES[name] && !CHOICES[name].includes(String(value))) return failed("invalid", `“${key}” must be one of ${CHOICES[name].join(", ")}.`)
    if (themeFont && key.startsWith("font")) return failed("invalid", "The theme in use brings its own font, so this would change nothing. Use another theme, or ask the user to edit it.")
  }
  return done(changes as Partial<Settings>)
}

function profileFrom(args: Arguments, control: Control): Result<Profile> {
  const { profiles } = control.store.getState().settings
  const old = profiles.find((profile) => profile.id === args.id)
  if (args.id !== undefined && !old) return failed("notFound", "There is no such profile.")
  const name = string(args.name) || old?.name
  if (!name) return failed("invalid", "A profile needs a name.")
  const port = args.port === undefined ? null : Number(args.port)
  if (port !== null && !(Number.isInteger(port) && port > 0 && port < 65536)) return failed("invalid", "The port must be 1 to 65535.")
  const ssh = old?.target.type === "ssh" ? old.target : undefined
  const local = old?.target.type === "local" ? old.target : undefined
  const target: Profile["target"] | undefined =
    args.host !== undefined
      ? { type: "ssh", host: string(args.host), user: string(args.user) || (ssh?.user ?? ""), port: port ?? ssh?.port ?? null, identityFiles: ssh?.identityFiles ?? [], jumps: ssh?.jumps ?? [] }
      : args.program !== undefined
        ? { type: "local", program: string(args.program), args: Array.isArray(args.args) ? args.args.map(String) : [], cwd: string(args.cwd) || (local?.cwd ?? "") }
        : old?.target
  if (!target || (target.type === "ssh" && !target.host)) return failed("invalid", "Give a host for a server, or a program.")
  if (args.host !== undefined && target.type === "ssh" && !(isAddress(target.host) && isAddress(target.user))) return failed("invalid", "The host or user has characters that aren’t allowed.")
  return done({
    id: old?.id ?? crypto.randomUUID(),
    name,
    group: args.group === undefined ? (old?.group ?? "") : string(args.group),
    icon: old?.icon ?? (target.type === "ssh" ? "server" : "terminal"),
    color: old?.color ?? "",
    fixedTitle: old?.fixedTitle ?? false,
    target,
  })
}

const pause = (milliseconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", finish)
      resolve()
    }
    const timer = setTimeout(finish, milliseconds)
    signal.addEventListener("abort", finish)
    if (signal.aborted) finish()
  })

/** Everything from the command's own line on, or the last lines if it isn't there. */
export function outputOf(control: Control, id: string, command: string): string {
  const read = control.readScrollback(id, READ_LINES)
  if (!read.ok) return ""
  const at = read.value.lastIndexOf(command.split("\n")[0])
  return at < 0 ? read.value.split("\n").slice(-60).join("\n") : read.value.slice(at)
}

async function runCommand({ control, signal, stamp }: ToolContext, args: Arguments): Promise<Result<unknown>> {
  const id = string(args.pane)
  const command = string(args.command).trimEnd()
  if (!command) return failed("invalid", "There is no command.")
  // Escape sequences could do more in the shell than what the user was shown.
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(command)) return failed("invalid", "A command can’t hold control characters. Use press_keys.")
  if (control.store.getState().panes[id]?.commandRunning)
    return failed("invalid", "A program is running in this pane. Type into it with type_text, or use another pane.")
  const seconds = Math.min(MAX_WAIT, Math.max(1, Number(args.wait_seconds) || DEFAULT_WAIT))
  // Code that was put at the prompt waits there for the user's own Enter.
  if (control.hasUnfinishedInput(id))
    return failed("invalid", "The user has unfinished text at this prompt, which the command would be added to. Ask them to finish or clear it, or use another pane.")
  let started = false
  let wake = () => {}
  let ended: { code: number | null } | null = null
  const stop = control.subscribe((event) => {
    if (!("pane" in event) || event.pane !== id) return
    if (event.type === "commandStarted") started = true
    if (event.type === "exited" || event.type === "paneClosed") ended ??= { code: null }
    if (event.type === "commandFinished" && started) ended ??= { code: event.code }
    if (ended) wake()
  })
  const finished = new Promise<void>((resolve) => {
    wake = resolve
  })
  try {
    const sent = await control.sendText(id, `${command}\r`, stamp)
    if (!sent.ok) return sent
    const end = Date.now() + seconds * 1000
    await Promise.race([finished, pause(START_TIME, signal)])
    if (started) await Promise.race([finished, pause(end - Date.now(), signal)])
    else {
      let last = ""
      while (!ended && !signal.aborted && Date.now() < end) {
        await Promise.race([finished, pause(STILL, signal)])
        const now = outputOf(control, id, command)
        if (now === last) break
        last = now
      }
    }
    // The assistant sees the failure itself.
    control.dismissFailure(id)
    const result = ended as { code: number | null } | null
    return done({
      terminal_output: outputOf(control, id, command),
      exit_code: result ? result.code : null,
      state: result ? "finished" : started ? "still running" : "unknown, the shell doesn’t report when commands end",
    })
  } finally {
    stop()
  }
}

/** Everything the model can do. Each one is a call into the control layer. */
export const TOOLS = {
  list_tabs: {
    description: "Lists the open tabs with their panes, ids, titles, folders, and the last exit codes. A pane of kind file shows a file and has no terminal.",
    parameters: {},
    asks: () => false,
    label: () => "Listed the open tabs",
    run: ({ control }) => done(control.listTabs()),
  },
  read_terminal: {
    description: "Reads text from a pane: what is on screen, its last lines including scrollback, or the selected text.",
    parameters: { pane, what: oneOf(["screen", "scrollback", "selection"], "Default: screen"), lines: integer("For scrollback, 1 to 1000. Ask for no more than needed.") },
    required: ["pane"],
    asks: (args, working) => args.pane !== working,
    label: (args, where) => (args.what === "scrollback" ? `Read the last ${args.lines ?? 100} lines of ${where}` : args.what === "selection" ? `Read the selection in ${where}` : `Read the screen of ${where}`),
    run: ({ control }, args) => {
      const id = string(args.pane)
      const read =
        args.what === "scrollback"
          ? control.readScrollback(id, Math.min(1000, Number(args.lines ?? 100)))
          : args.what === "selection"
            ? control.readSelection(id)
            : control.readScreen(id)
      return read.ok ? done({ terminal_output: read.value }) : read
    },
  },
  run_command: {
    description: "Types a shell command into a pane, presses Enter, waits for it to end and returns its output. For programs that keep running, set a short wait.",
    parameters: { pane, command: text("The command"), wait_seconds: integer(`How long to wait, ${DEFAULT_WAIT} by default, at most ${MAX_WAIT}`) },
    required: ["pane", "command"],
    types: true,
    asks: always,
    label: (_, where) => `Run in ${where}`,
    detail: (args) => string(args.command),
    run: runCommand,
  },
  type_text: {
    description: "Types text into a pane as the keyboard would, without pressing Enter. For programs that ask for input.",
    parameters: { pane, text: text("The text") },
    required: ["pane", "text"],
    types: true,
    asks: always,
    label: (_, where) => `Type in ${where}`,
    detail: (args) => string(args.text).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, (char) => `^${String.fromCharCode(char.charCodeAt(0) ^ 64)}`),
    run: ({ control, stamp }, args) => control.sendText(string(args.pane), string(args.text), stamp),
  },
  press_keys: {
    description: "Presses keys in a pane, one after the other: Enter, Tab, Escape, Up, Down, Left, Right, Home, End, PageUp, PageDown, Backspace, Delete, Space, Ctrl+C, Alt+b.",
    parameters: { pane, keys: { type: "array", items: { type: "string" }, description: "The keys" } },
    required: ["pane", "keys"],
    types: true,
    asks: always,
    label: (_, where) => `Press keys in ${where}`,
    detail: (args) => (Array.isArray(args.keys) ? args.keys.join("  ") : ""),
    run: ({ control, stamp }, args) => (Array.isArray(args.keys) ? control.sendKeys(string(args.pane), args.keys.map(String), stamp) : failed("invalid", "Give a list of keys.")),
  },
  open_tab: {
    description: "Opens a tab with a shell, or with a saved profile.",
    parameters: { profile: text("A profile's id from list_profiles"), folder: text("The folder a shell starts in"), show: flag("Whether to switch to it. Default: true") },
    asks: always,
    label: () => "Open a tab",
    detail: (args, control) => [profileName(control, string(args.profile)), string(args.folder)].filter(Boolean).join("\n"),
    run: ({ control }, args) => control.openTab({ profile: string(args.profile) || null, cwd: string(args.folder) || null, focus: args.show !== false }),
  },
  split_pane: {
    description: "Splits a pane and opens a shell or a profile beside or below it.",
    parameters: { pane, direction: oneOf(["right", "down"], "Where the new pane goes"), profile: text("A profile's id; the same as the split pane by default") },
    required: ["pane", "direction"],
    asks: always,
    label: (args, where) => `Split ${where} ${args.direction === "down" ? "down" : "right"}`,
    detail: (args, control) => profileName(control, string(args.profile)),
    run: ({ control }, args) =>
      control.splitPane(string(args.pane), args.direction === "down" ? "column" : "row", args.profile === undefined ? {} : { profile: string(args.profile) || null }),
  },
  close_pane: {
    description: "Closes a pane. The app asks the user first if a program is still running in it.",
    parameters: { pane },
    required: ["pane"],
    asks: always,
    label: (_, where) => `Close ${where}`,
    run: ({ control }, args) => control.closePane(string(args.pane)),
  },
  restart_pane: {
    description: "Starts the program again in a pane whose program or connection has ended.",
    parameters: { pane },
    required: ["pane"],
    asks: always,
    label: (_, where) => `Restart ${where}`,
    run: ({ control }, args) => control.restartPane(string(args.pane)),
  },
  show_pane: {
    description: "Switches to a pane and its tab.",
    parameters: { pane },
    required: ["pane"],
    asks: always,
    label: (_, where) => `Switch to ${where}`,
    run: ({ control }, args) => control.focusPane(string(args.pane)),
  },
  find_text: {
    description: "Searches a pane's scrollback for text and scrolls to a match.",
    parameters: { pane, text: text("What to find") },
    required: ["pane", "text"],
    asks: always,
    label: (_, where) => `Find in ${where}`,
    detail: (args) => string(args.text),
    run: ({ control }, args) => control.find(string(args.pane), string(args.text)),
  },
  close_tab: {
    description: "Closes a tab. The app asks the user first if a program is still running in it.",
    parameters: { tab },
    required: ["tab"],
    asks: always,
    label: (_, where) => `Close the tab ${where}`,
    run: ({ control }, args) => control.closeTab(string(args.tab)),
  },
  rename_tab: {
    description: "Renames a tab. An empty name lets the title follow the shell again.",
    parameters: { tab, name: text("The new name") },
    required: ["tab", "name"],
    asks: always,
    label: (_, where) => `Rename the tab ${where}`,
    detail: (args) => string(args.name),
    run: ({ control }, args) => control.renameTab(string(args.tab), string(args.name)),
  },
  move_tab: {
    description: "Moves a tab to another place in the list.",
    parameters: { tab, index: integer("The new place, counted from 0") },
    required: ["tab", "index"],
    asks: always,
    label: (args, where) => `Move the tab ${where} to place ${Number(args.index) + 1}`,
    run: ({ control }, args) => (Number.isInteger(args.index) ? control.moveTab(string(args.tab), Number(args.index)) : failed("invalid", "The index must be a whole number.")),
  },
  list_profiles: {
    description: "Lists the saved profiles: servers and programs, with their ids, groups and addresses.",
    parameters: {},
    asks: always,
    label: () => "Read your profiles and server addresses",
    run: ({ control }) =>
      done(control.store.getState().settings.profiles.map(({ id, name, group, target }) => ({ id, name, group, ...(target.type === "ssh" ? { host: target.host, user: target.user, port: target.port } : { program: target.program }) }))),
  },
  save_profile: {
    description: "Adds a profile, or changes the one with this id. Give a host for a server or a program for a local one.",
    parameters: {
      id: text("Only to change an existing profile"), name: text("Its name"), group: text("Its group"), host: text("A server's host name or ssh alias"), user: text("The user on that server"),
      port: integer("The port of that server"), program: text("A local program"), args: { type: "array", items: { type: "string" }, description: "Its arguments" }, cwd: text("The folder a local program starts in"),
    },
    asks: always,
    label: (args) => (args.id ? "Change a profile" : "Add a profile"),
    detail: (args, control) =>
      Object.entries(args).map(([key, value]) => (key === "id" ? `profile: ${profileName(control, string(value))}` : `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)).join("\n"),
    run: async ({ control }, args) => {
      const made = profileFrom(args, control)
      if (!made.ok) return made
      const { profiles } = control.store.getState().settings
      const known = profiles.some((profile) => profile.id === made.value.id)
      const saved = await control.changeSettings({ profiles: known ? profiles.map((profile) => (profile.id === made.value.id ? made.value : profile)) : [...profiles, made.value] })
      return saved.ok ? done({ id: made.value.id }) : saved
    },
  },
  delete_profile: {
    description: "Deletes a saved profile. The app asks the user again first.",
    parameters: { id: text("The profile's id") },
    required: ["id"],
    asks: always,
    label: () => "Delete a profile",
    detail: (args, control) => profileName(control, string(args.id)),
    run: ({ control }, args) => control.deleteProfile(string(args.id)),
  },
  list_docker: {
    description: "Lists Docker containers, images, volumes and networks of one machine, with their ids, states, compose projects and what uses them.",
    parameters: { pane: machinePane },
    onMachine: true,
    asks: always,
    label: (_, where) => `Read what Docker has on ${where}`,
    run: async ({ control, machine }) => {
      const read = await control.dockerState(machine)
      return read.ok ? done({ machine: machine.name, ...read.value }) : read
    },
  },
  read_container_log: {
    description: "Reads the last lines of a container's log.",
    parameters: { pane: machinePane, container: text("The container's name or id"), lines: integer("1 to 1000. Default: 100") },
    required: ["container"],
    onMachine: true,
    asks: always,
    label: (args, where) => `Read the log of ${string(args.container).slice(0, 40)} on ${where}`,
    run: async ({ control, machine }, args) => {
      const read = await control.dockerLogs(machine, string(args.container), Math.min(1000, Math.max(1, Number(args.lines) || 100)))
      return read.ok ? done({ log: read.value.join("\n") }) : read
    },
  },
  act_on_docker: {
    description: "Starts, stops, restarts or removes a Docker item. Only containers and projects start and stop. Removing a project takes down its containers and networks. The app asks the user again before it removes anything.",
    parameters: {
      pane: machinePane,
      kind: oneOf(["container", "image", "volume", "network", "project"], "What it is; project is a compose project"),
      action: oneOf(["start", "stop", "restart", "remove"], "What to do"),
      id: text("Its name or id from list_docker"),
    },
    required: ["kind", "action", "id"],
    onMachine: true,
    asks: always,
    label: (args, where) => `${{ start: "Start", stop: "Stop", restart: "Restart", remove: "Remove" }[string(args.action)] ?? "Change"} a Docker ${string(args.kind)} on ${where}`,
    detail: (args) => string(args.id),
    run: ({ control, machine }, args) => {
      if (!["container", "image", "volume", "network", "project"].includes(string(args.kind)) || !["start", "stop", "restart", "remove"].includes(string(args.action))) return failed("invalid", "There is no such action.")
      return control.dockerAct(machine, args.kind as DockerKind, args.action as DockerAction, string(args.id))
    },
  },
  read_monitor: {
    description: "Reads what one machine is doing: processor, memory, disks, network and its busiest processes. Shares of the processor are percent of all cores together, sizes are bytes and rates are bytes per second.",
    parameters: { pane: machinePane, sort: oneOf(["cpu", "memory"], "What the processes are sorted by. Default: cpu"), count: integer("How many processes, 1 to 100. Default: 15") },
    onMachine: true,
    asks: always,
    label: (_, where) => `Read what ${where} is doing`,
    run: async ({ control, machine }, args) => {
      const read = await control.systemSample(machine)
      if (!read.ok) return read
      const { processes, cpu, cores, memory, swap, disks, diskRead, diskWritten, received, sent } = read.value
      const sort = args.sort === "memory" ? "memory" : "cpu"
      const count = Math.min(100, Math.max(1, Number(args.count) || 15))
      return done({ machine: machine.name, cpu, cores, memory, swap, disks, diskRead, diskWritten, received, sent, processes: processes.toSorted((a, b) => b[sort] - a[sort]).slice(0, count) })
    },
  },
  end_process: {
    description: "Ends one of the user's own processes. The app asks the user again first. Take pid and started from read_monitor, and name the same pane as there.",
    parameters: { pane: machinePane, pid: integer("Its pid"), started: integer("Its started value"), force: flag("End it at once, without letting it finish. Default: false") },
    required: ["pid", "started"],
    onMachine: true,
    asks: always,
    label: (args, where) => (args.force === true ? `Force a process on ${where} to end` : `End a process on ${where}`),
    detail: (args) => `Process ${Number(args.pid)}`,
    run: async ({ control, machine }, args) => {
      const read = await control.systemSample(machine)
      if (!read.ok) return read
      const process = read.value.processes.find(({ pid, started }) => pid === args.pid && started === args.started)
      return process ? control.endProcess(machine, process, args.force === true) : failed("notFound", "There is no such process now.")
    },
  },
  open_container_shell: {
    description: "Opens a shell inside a running container, in a new tab.",
    parameters: { pane: machinePane, container: text("The container's name or id") },
    required: ["container"],
    onMachine: true,
    asks: always,
    label: (_, where) => `Open a shell in a container on ${where}`,
    detail: (args) => string(args.container),
    run: ({ control, machine }, args) => control.openContainerShell(machine, string(args.container), string(args.container)),
  },
  read_settings: {
    description: "Reads the app's settings and the shortcuts. Themes have their own tool, list_themes.",
    parameters: {},
    asks: () => false,
    label: () => "Read the app’s settings",
    run: ({ control }) => {
      const { settings } = control.store.getState()
      const shortcuts = Object.fromEntries(ACTION_IDS.map((id) => [id, keysOf(id, settings)]))
      return done({ ...Object.fromEntries(CHANGEABLE.map((key) => [key, settings[key]])), shortcuts })
    },
  },
  change_settings: {
    description: `Changes app settings. Keys: ${CHANGEABLE.join(", ")}.`,
    parameters: { changes: { type: "object", description: "Each setting to change with its new value" } },
    required: ["changes"],
    asks: always,
    label: () => "Change settings",
    detail: (args) => Object.entries((args.changes ?? {}) as object).map(([key, value]) => `${key}: ${value}`).join("\n"),
    run: async ({ control }, args) => {
      if (typeof args.changes !== "object" || !args.changes) return failed("invalid", "Give the settings to change.")
      const checked = checkedSettings(args.changes as Arguments, control.store.getState().settings, themeOf(control.store.getState()).font !== null)
      return checked.ok ? control.changeSettings(checked.value) : checked
    },
  },
  list_themes: {
    description: "Lists the themes, which set the colours of the app and the terminal, with their ids and which one is in use.",
    parameters: {},
    asks: () => false,
    label: () => "Listed the themes",
    run: ({ control }) => done(control.listThemes()),
  },
  use_theme: {
    description: "Switches to a theme. Whether its dark or light half shows is the setting appearance.",
    parameters: { theme: text("The theme's id from list_themes") },
    required: ["theme"],
    asks: always,
    label: () => "Switch the theme",
    detail: (args, control) => themeName(control, string(args.theme)),
    run: ({ control }, args) => control.chooseTheme(string(args.theme)),
  },
  set_shortcut: {
    description: "Sets the shortcuts of an action. A shortcut looks like Ctrl+Shift+T; keys pressed one after the other are separated by a space.",
    parameters: { action: oneOf(ACTION_IDS, "The action"), keys: { type: "array", items: { type: "string" }, description: "All its shortcuts; empty for none" } },
    required: ["action", "keys"],
    asks: always,
    label: (args) => `Set the shortcut for “${ACTIONS[args.action as ActionId]?.label ?? args.action}”`,
    detail: (args) => (Array.isArray(args.keys) ? args.keys.join(", ") || "None" : ""),
    run: ({ control }, args) => {
      if (!(string(args.action) in ACTIONS) || !Array.isArray(args.keys)) return failed("invalid", "Give an action and a list of shortcuts.")
      return control.changeSettings({ shortcuts: { ...control.store.getState().settings.shortcuts, [string(args.action)]: args.keys.map(String) } })
    },
  },
  run_action: {
    description: `Runs one of the app's own commands on the current pane or tab: ${ACTION_IDS.map((id) => `${id} (${ACTIONS[id].label})`).join(", ")}.`,
    parameters: { action: oneOf(ACTION_IDS, "The command") },
    required: ["action"],
    asks: always,
    label: (args) => ACTIONS[args.action as ActionId]?.label ?? "Run a command of the app",
    run: ({ control }, args) => {
      if (!(string(args.action) in ACTIONS)) return failed("notFound", "There is no such command.")
      const action = ACTIONS[args.action as ActionId] as Action
      return runAction(control, args.action as ActionId) ? done() : failed("invalid", `“${action.label}” has nothing to do now.`)
    },
  },
} satisfies Record<string, Tool>

export const toolNamed = (name: string): Tool | undefined => (Object.hasOwn(TOOLS, name) ? TOOLS[name as keyof typeof TOOLS] : undefined)

/** The tools as Chat Completions wants them. */
export const TOOL_LIST = Object.entries(TOOLS as Record<string, Tool>).map(([name, { description, parameters, required = [] }]) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties: parameters, required } },
}))
