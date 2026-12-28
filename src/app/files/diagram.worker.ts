/// <reference lib="webworker" />
/** Tries one diagram at a time away from the page, which can give up on one that takes too long. */
import { detectType, load, render, type RenderOptions } from "pele/lazy"

export type Asked = { source: string; options: RenderOptions }
/** What a try came to. A mistake in the diagram is for the page to find and name. */
export type Tried = "drawing" | "done" | "unloaded"

const say = (tried: Tried) => self.postMessage(tried)

self.onmessage = async ({ data: { source, options } }: MessageEvent<Asked>) => {
  try {
    await load(detectType(source))
  } catch {
    return say("unloaded")
  }
  // The time counts from here, after what has to be loaded.
  say("drawing")
  try {
    render(source, options)
  } catch {
    // It ended, which is all that was asked.
  }
  say("done")
}
