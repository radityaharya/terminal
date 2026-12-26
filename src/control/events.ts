export type PaneState = "waiting" | "connecting" | "running" | "ended"

export type ControlEvent =
  | { type: "paneOpened"; pane: string; tab: string }
  | { type: "paneClosed"; pane: string }
  | { type: "focused"; pane: string; tab: string }
  | { type: "titleChanged"; pane: string; title: string }
  | { type: "workingDirectoryChanged"; pane: string; path: string }
  | { type: "stateChanged"; pane: string; state: PaneState }
  | { type: "exited"; pane: string; code: number | null; signal: number | null }
  | { type: "bell"; pane: string }
  | { type: "commandStarted"; pane: string }
  /** The user typed in a pane. What was typed is never part of an event. */
  | { type: "typed"; pane: string }
  /** The user wants the assistant to look at something. */
  | { type: "helpAsked"; pane: string; text: string }
  | { type: "commandFinished"; pane: string; code: number | null; milliseconds: number }

export type Listener = (event: ControlEvent) => void

export class Events {
  private readonly listeners = new Set<Listener>()

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(event: ControlEvent): void {
    for (const listener of [...this.listeners]) listener(event)
  }
}
