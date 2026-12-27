import { getCurrentWindow } from "@tauri-apps/api/window"

/*
 * On Wayland neither GTK 3 nor the web view is told that the window is minimised, and frames keep
 * coming. So this goes by the app's own button. The window is back once it has the focus or is used.
 */
const BACK = ["focus", "pointerdown", "keydown"] as const

let minimised: Promise<void> | null = null

export function minimise(leave = () => getCurrentWindow().minimize(), page: EventTarget = window) {
  minimised ??= new Promise((resolve) => {
    const back = () => {
      for (const event of BACK) page.removeEventListener(event, back, true)
      minimised = null
      resolve()
    }
    for (const event of BACK) page.addEventListener(event, back, true)
    leave().catch(back)
  })
}

/** Waits as long as the window is minimised. */
export const untilShown = (): Promise<void> => minimised ?? Promise.resolve()
