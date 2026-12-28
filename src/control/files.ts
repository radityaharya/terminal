import type { FindResult } from "@/engine/types"
import type { SavedFile, SavedFiles } from "@/ipc/bindings"

/** A file that is open in a pane. */
export type FileRef = SavedFile & {
  id: string
  /** The server's connection, if there is one. */
  machine: string | null
  unsaved: boolean
  /** What happened on disk to a file with unsaved changes. */
  stale?: "changed" | "gone"
  saving?: boolean
  /** The unsaved text and what is on disk are being shown side by side. */
  comparing?: boolean
  /** For a file with a preview: which of the two is shown, and whether both are where there is room. */
  view?: "edit" | "preview"
  both?: boolean
  /** Its server's connection was lost, and no other leads there yet. */
  offline?: boolean
}

/** As the app says it of a connection that is gone. */
export const isClosed = (reason: string) => reason.includes("connection to this server has closed")

/** The text of a file as the editor holds it. */
export type Draft = {
  text(): string
  /** Whether it differs from what was last read or written. */
  changed(): boolean
  /** `text` is on disk now. Says whether more was typed since. */
  saved(text: string): boolean
  /** Takes over what is on disk now. */
  load(text: string): void
  jump(line: number, column: number): void
}

export type Files = { open: FileRef[]; active: number }

/** What a file pane has on screen. */
export type FileView = {
  focus(): void
  /** Reads the file again, as it was opened again. */
  reload(): void
  selection(): string
  find(query: string, direction: "next" | "previous"): FindResult
  findCount(): FindResult
  endFind(): void
  replace?(query: string, insert: string, all: boolean): FindResult
  /** For a view with a size of its own. False when it has none to change. */
  zoom?(step: number | "reset"): boolean
}

/** Which of a pane's files have a tab where there is room for so many. The one in front always has one. */
export function shownTabs(count: number, active: number, room: number): number[] {
  const shown = Array.from({ length: Math.min(count, Math.max(1, room)) }, (_, at) => at)
  if (active >= shown.length) shown[shown.length - 1] = active
  return shown
}

export const frontFile = (files: Files | null): FileRef | undefined => files?.open[files.active]

export const fileName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path

export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || (path.startsWith("/") ? "/" : null)

/** The same path on the same machine. A server is the same when it is reached the same way. */
export const sameFile = (a: FileRef, b: FileRef) =>
  a.path === b.path && a.server === b.server && (a.server === null || (a.profile === b.profile && a.way === b.way && (a.profile !== null || a.machine === b.machine)))

/** A machine as files name it: all null on this computer. */
export type FilesOn = Pick<FileRef, "server" | "machine" | "profile" | "way">

export const HERE_FILES: FilesOn = { server: null, machine: null, profile: null, way: null }

export const isOn = (file: FileRef, on: FilesOn) => sameFile(file, { ...file, ...on })

/** What the search finds a tab by, also for the files behind the one in front. */
export const searchTerms = (files: FileRef[]) => files.map(({ path, server }) => `${path} ${server ?? ""}`).join(" ")

/** Lines and columns count from 1. Anything else would keep the whole session from being saved. */
export const countFrom1 = (value: number) => (Number.isInteger(value) && value > 0 && value < 2 ** 32 ? value : 1)

export const savedFiles = ({ open, active }: Files): SavedFiles => ({
  open: open.map(({ path, server, profile, way, line, column }) => ({ path, server, profile, way, line, column })),
  active,
})
