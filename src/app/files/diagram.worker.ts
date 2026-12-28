/// <reference lib="webworker" />
/** Tries one diagram at a time away from the page, which can give up on one that takes too long. */
import { detectType, load, render, type RenderOptions } from "pele/lazy"

export type Asked = { source: string; options: RenderOptions }
/** What a try came to, with the length of the drawing. A mistake in the diagram is for the page to find and name. */
export type Tried = "drawing" | "unloaded" | { size: number }

const say = (tried: Tried) => self.postMessage(tried)

self.onmessage = async ({ data: { source, options } }: MessageEvent<Asked>) => {
  try {
    await load(detectType(source))
  } catch {
    return say("unloaded")
  }
  // The time counts from here, after what has to be loaded.
  say("drawing")
  let size = 0
  try {
    size = render(source, options).svg.length
  } catch {
    // It ended without a drawing, which is for the page to say.
  }
  say({ size })
}
