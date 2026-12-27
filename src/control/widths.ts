import type { Settings } from "@/ipc/bindings"

/** The parts of the window that can be dragged wider or narrower. */
export type Part = "tabWidth" | "sidebarWidth" | "toolWidth"

/** In pixels. The sidebar and the tool also always leave the terminal `TERMINAL`. Rust keeps the same limits. */
export const WIDTHS: Record<Part, { min: number; max: number; usual: number }> = {
  tabWidth: { min: 96, max: 400, usual: 192 },
  sidebarWidth: { min: 180, max: 480, usual: 224 },
  toolWidth: { min: 320, max: 4000, usual: 352 },
}
export const TERMINAL = 320

/** `room` is the most that fits now. The least wins over it, so a part never gets too small to use. */
export function limitWidth(part: Part, width: number, room = Number.POSITIVE_INFINITY): number {
  const { min, max } = WIDTHS[part]
  return Math.round(Math.max(min, Math.min(width, max, room)))
}

export const widthOf = ({ settings, resizing }: { settings: Settings; resizing: Resizing | null }, part: Part): number =>
  resizing?.part === part ? resizing.width : limitWidth(part, settings[part] ?? WIDTHS[part].usual)

/** A width while its edge is being dragged. It is saved when the edge is let go. */
export type Resizing = { part: Part; width: number }

export const TAB_GAP = 4

/** Tabs that don't all fit shrink to this before some are hidden. */
export const leastTab = (width: number) => Math.max(WIDTHS.tabWidth.min, Math.round(width * 0.75))

/** The tabs that fit whole, and the width at which they fill the room. Null when all of them fit. */
export function pageOf(count: number, room: number, width: number): { fitting: number; width: number } | null {
  const fitting = Math.max(1, Math.floor(room / (leastTab(width) + TAB_GAP)))
  return count > fitting ? { fitting, width: room / fitting - TAB_GAP } : null
}

/** The width to choose so that tabs now `shown` this wide become `wanted` wide. Shrunk tabs are narrower than chosen. */
export function chosenFor(wanted: number, shown: number, chosen: number, paged: boolean): number {
  return paged || wanted > shown ? chosen * (wanted / shown) : wanted
}
