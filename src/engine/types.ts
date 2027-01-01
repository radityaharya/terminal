import type { SessionEvent, Settings, Stamp, Theme, ZellijAttach } from "@/ipc/bindings"

export type FindResult = { index: number; count: number }
export type Scroll = { lines: number } | { pages: number } | "top" | "bottom"

export type Look = { settings: Settings; theme: Theme; dark: boolean; fontSize: number }

/** A profile, or a command with its arguments, or else the login shell. */
export type Program = { profile: string | null; command: string[] | null; zellij?: ZellijAttach | null; machine: string | null; cwd: string | null }

/** What a pane tells the control layer. */
export type PaneHooks = {
  session(event: SessionEvent): void
  title(title: string): void
  bell(): void
  selected(text: string): void
  clipboard(text: string): void
  /** The user dragged in a program that takes the mouse, and nothing was copied. */
  dragged(): void
  link(url: string): void
  /** Whether addresses of the machine itself, such as localhost:3000, mean a server. */
  onServer(): boolean
  focused(): void
  /** Where each name leads from the pane's folder, for those that are a file. */
  files(names: string[]): Promise<(string | null)[]>
  openFile(path: string, line: number, column: number): void
  /** The user typed or pasted this. */
  typed(text: string): void
  /** The user pressed Enter. If that fills in a password, this resolves to whether it was still wanted. */
  fill(): Promise<boolean> | null
  /** Enter was pressed after the program ended. */
  restart(): void
  /** Ctrl+D was pressed after the program ended. */
  close(): void
  failed(message: string): void
}

/** One terminal and its session. Nothing here passes through React. */
export interface PaneEngine {
  /** Moves the terminal into a visible container and sizes it to fit. */
  attach(container: HTMLElement): void
  detach(): void
  /** Resolves once the program runs, or rejects with the reason it could not. */
  start(program: Program): Promise<void>
  send(text: string): void
  /** As if a key of the keyboard had been pressed: the held modifiers count, and so does the cursor mode. */
  type(text: string): void
  /** Sends only if the pane is still what it was at the stamp, and says whether it did. */
  sendIfSame(text: string, stamp: Stamp | null): Promise<boolean>
  /** What is typed after this waits until the text is there and sent. Without text, `otherwise` runs in its place. */
  paste(text: string | Promise<string>, otherwise?: () => void): Promise<void>
  selection(): string
  clearSelection(): void
  selectAll(): void
  /** Logical lines; wrapped rows are joined. */
  screen(): string
  scrollback(lines: number): string
  /** From now on follows the next command. The result tells what it printed, or null if that can't be told. */
  watchOutput(): () => string | null
  find(query: string, direction: "next" | "previous"): FindResult
  /** The matches by now, without moving. */
  findCount(): FindResult
  endFind(): void
  scroll(to: Scroll): void
  clear(): void
  /** True when a program such as vim takes the mouse. */
  takesMouse(): boolean
  /** True when a program has the whole screen or the mouse. */
  takesOver(): boolean
  apply(look: Look): void
  focus(): void
  dispose(): void
}

export type EngineFactory = (pane: string, look: Look, hooks: PaneHooks) => PaneEngine
