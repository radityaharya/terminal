/// <reference lib="webworker" />
/** Draws one diagram at a time away from the page, which can give up on one that takes too long. */
import { detectType, load, PeleError, render, type RenderOptions } from "pele/lazy"

export type Asked = { source: string; options: RenderOptions }
export type Drawn = { svg: string } | { line: number; reason: string }
export type Said = "drawing" | "unloaded" | Drawn

declare const self: DedicatedWorkerGlobalScope

// The page's fonts aren't the worker's, and text measured in another one doesn't fit its box.
const FACES = [
  ["Instrument Sans", "instrument-sans-400", "400"],
  ["Instrument Sans", "instrument-sans-500", "500"],
  ["Instrument Sans", "instrument-sans-600", "600"],
  ["JetBrains Mono", "jetbrains-mono-500", "500"],
  ["JetBrains Mono", "jetbrains-mono-600", "600"],
]
const fonts = Promise.allSettled(
  FACES.map(([family, file, weight]) => {
    const face = new FontFace(family, `url(/fonts/${file}.woff2)`, { weight })
    self.fonts.add(face)
    return face.load()
  }),
)

const say = (said: Said) => self.postMessage(said)

self.onmessage = async ({ data: { source, options } }: MessageEvent<Asked>) => {
  try {
    await Promise.all([fonts, load(detectType(source))])
  } catch {
    return say("unloaded")
  }
  // The time counts from here, after what has to be loaded.
  say("drawing")
  try {
    say({ svg: render(source, options).svg })
  } catch (error) {
    say({ line: error instanceof PeleError ? error.line : 0, reason: String((error as Error).message ?? error) })
  }
}
