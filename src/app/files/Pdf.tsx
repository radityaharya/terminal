import { AnnotationMode, getDocument, GlobalWorkerOptions, PasswordResponses, type PDFDocumentLoadingTask } from "pdfjs-dist/legacy/build/pdf.mjs"
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs"
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { FileRef } from "@/control/files"
import type { FindResult } from "@/engine/types"
import { useControl } from "../context"
import { targetOf } from "./links"
import "./pdf.css"

GlobalWorkerOptions.workerSrc = worker

export type PdfHandle = {
  focus(): void
  find(query: string, direction: "next" | "previous"): FindResult
  findCount(): FindResult
  endFind(): void
  zoom(step: number | "reset"): void
  goTo(page: number): void
}

export type PdfPlace = { page: number; pages: number; percent: number }

type Props = {
  ref: Ref<PdfHandle>
  pane: string
  file: FileRef
  version: string
  /** Nothing where no page can be shown. */
  onPlace: (place: PdfPlace | null) => void
}

/** Where each file was left: how far down which page, which holds at any width. */
const places = new Map<string, { scale: string; page: number; down: number; left: number }>()

const pageOf = (pages: HTMLElement, page: number) => pages.children[page - 1] as HTMLElement | undefined

const ASKS = {
  first: "This PDF is protected by a password.",
  wrong: "That password doesn’t open it. Try again.",
  changed: "It was written again, and the password no longer opens it.",
}

const NOTHING: FindResult = { index: -1, count: 0 }

function whyNot(error: unknown): string {
  const name = error instanceof Error ? error.name : ""
  if (name === "InvalidPDFException") return "This PDF is damaged, so it can’t be shown."
  return `Couldn’t show this PDF. ${error instanceof Error ? error.message : String(error)}`
}

export default function Pdf({ ref, pane, file, version, onPlace }: Props) {
  const control = useControl()
  const container = useRef<HTMLDivElement>(null)
  const pages = useRef<HTMLDivElement>(null)
  const open = useRef<{ viewer: PDFViewer; events: EventBus } | null>(null)
  const found = useRef(NOTHING)
  const query = useRef("")
  const [state, setState] = useState<"loading" | "checking" | "shown" | { failed: string } | { asks: keyof typeof ASKS }>("loading")
  const asks = typeof state === "object" && "asks" in state ? state.asks : null
  const field = useRef<HTMLInputElement>(null)
  const answer = useRef<(password: string) => void>(undefined)
  const [tries, setTries] = useState(0)
  // What a lost connection stopped is asked for again once it is back.
  useEffect(() => {
    if (!file.offline && typeof state === "object" && "failed" in state) setTries((tries) => tries + 1)
  }, [file.offline, file.machine])
  // Asked for in the pane that has the keyboard, it is typed straight away.
  useEffect(() => {
    const at = document.activeElement
    if (asks && control.focusedPane() === pane && (at === document.body || container.current!.closest("[data-file]")?.contains(at))) field.current?.focus()
  }, [asks])

  const zoom = (step: number | "reset") => {
    const viewer = open.current?.viewer
    if (!viewer?.pagesCount) return
    if (step === "reset") viewer.currentScaleValue = "page-width"
    else if (step > 0) viewer.increaseScale({ steps: step })
    else viewer.decreaseScale({ steps: -step })
  }

  useImperativeHandle(ref, () => ({
    focus: () => (field.current ?? container.current)?.focus({ preventScroll: true }),
    find: (text, direction) => {
      const events = open.current?.events
      if (!events) return NOTHING
      const again = text === query.current
      query.current = text
      if (!again) found.current = NOTHING
      if (text) events.dispatch("find", { source: null, type: again ? "again" : "", query: text, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: direction === "previous", matchDiacritics: false })
      else events.dispatch("findbarclose", { source: null })
      return found.current
    },
    findCount: () => found.current,
    endFind: () => {
      query.current = ""
      found.current = NOTHING
      open.current?.events.dispatch("findbarclose", { source: null })
    },
    zoom,
    goTo: (page) => {
      const viewer = open.current?.viewer
      if (viewer?.pagesCount) viewer.currentPageNumber = Math.min(viewer.pagesCount, Math.max(1, page))
    },
  }))

  useLayoutEffect(() => {
    const box = container.current!
    const column = pages.current!
    const gone = new AbortController()
    let task: PDFDocumentLoadingTask | undefined
    const events = new EventBus()
    const links = new PDFLinkService({ eventBus: events })
    // Nothing in a file may lead the window away: a web address is opened by the app, after a click.
    links.addLinkAttributes = (link: HTMLAnchorElement, url: string) => {
      link.href = "#"
      link.title = url
      link.onclick = () => {
        const target = targetOf(url, "/")
        if (target.type === "web") void control.openLinkFrom(pane, target.url).then((result) => control.report(result))
        return false
      }
    }
    const finder = new PDFFindController({ eventBus: events, linkService: links })
    const viewer = new PDFViewer({
      container: box,
      viewer: column,
      eventBus: events,
      linkService: links,
      findController: finder,
      // Forms are drawn as they were saved, and can't be filled in.
      annotationMode: AnnotationMode.ENABLE,
      annotationEditorMode: -1,
      maxCanvasPixels: 2 ** 25,
    })
    links.setViewer(viewer)

    // Noted while the pages are read: when another load takes their place, this box is
    // already out of the page by the time it is cleaned up, and measures nothing.
    let placed = false
    const note = () => {
      const page = pageOf(column, viewer.currentPageNumber)
      if (placed && page && box.isConnected && box.clientHeight) places.set(file.id, { scale: viewer.currentScaleValue, page: viewer.currentPageNumber, down: (box.scrollTop - page.offsetTop) / page.offsetHeight, left: box.scrollLeft })
    }
    events.on("updateviewarea", note)

    const tell = () => onPlace({ page: viewer.currentPageNumber, pages: viewer.pagesCount, percent: Math.round(viewer.currentScale * 100) })
    events.on("pagesinit", () => {
      const place = places.get(file.id)
      viewer.currentScaleValue = place?.scale ?? "page-width"
      // Written again with fewer pages, it opens on the last one.
      const page = place && pageOf(column, Math.min(place.page, viewer.pagesCount))
      if (page) box.scrollTo(place.left, page.offsetTop + place.down * page.offsetHeight)
      placed = true
      // The box the keyboard was in went with the load before.
      if (control.focusedPane() === pane && document.activeElement === document.body && !control.store.getState().finding) box.focus({ preventScroll: true })
      setState("shown")
      tell()
    })
    events.on("pagechanging", tell)
    events.on("scalechanging", tell)
    const count = ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
      found.current = { index: matchesCount.current - 1, count: matchesCount.total }
    }
    events.on("updatefindmatchescount", count)
    events.on("updatefindcontrolstate", count)

    void (async () => {
      const bytes = await control.readPdf(file.id, version)
      if (gone.signal.aborted) return
      if (!bytes.ok) return setState({ failed: bytes.error.message })
      try {
        let password = control.pdfPassword(file.id)
        let typed = false
        task = getDocument({
          password,
          data: new Uint8Array(bytes.value),
          cMapUrl: "/pdfjs/cmaps/",
          standardFontDataUrl: "/pdfjs/standard_fonts/",
          wasmUrl: "/pdfjs/wasm/",
          iccUrl: "/pdfjs/iccs/",
          enableXfa: false,
          maxImageSize: 100_000_000,
        })
        task.onPassword = (give: (password: string) => void, reason: number) => {
          answer.current = (entered) => {
            password = entered
            typed = true
            setState("checking")
            give(entered)
          }
          onPlace(null)
          setState({ asks: reason === PasswordResponses.NEED_PASSWORD ? "first" : typed ? "wrong" : "changed" })
        }
        const document = await task.promise
        if (gone.signal.aborted) return
        if (password !== undefined) control.keepPdfPassword(file.id, password)
        open.current = { viewer, events }
        links.setDocument(document)
        viewer.setDocument(document)
      } catch (error) {
        if (!gone.signal.aborted) setState({ failed: whyNot(error) })
      }
    })()

    // Fitted to the width, it stays fitted as the pane changes.
    const watch = new ResizeObserver(() => {
      if (!open.current || !box.clientWidth) return
      const scale = viewer.currentScaleValue
      if (scale === "page-width") viewer.currentScaleValue = scale
      viewer.update()
    })
    watch.observe(box)
    box.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey) return
        event.preventDefault()
        zoom(event.deltaY < 0 ? 1 : -1)
      },
      { passive: false, signal: gone.signal },
    )

    return () => {
      note()
      open.current = null
      answer.current = undefined
      found.current = NOTHING
      query.current = ""
      watch.disconnect()
      gone.abort()
      viewer.setDocument(null as never)
      void task?.destroy()
      setState("loading")
    }
  }, [file.id, version, tries])

  return (
    <div className="relative min-h-0 flex-1">
      {/* A new one for each load, as a viewer leaves its listeners on it. It isn't given a signal
          to take them off: with one, WebKit keeps PDF.js's selection listener after its pages are gone. */}
      <div key={`${version} ${tries}`} ref={container} data-pdf tabIndex={-1} className="absolute inset-0 overflow-auto pt-2 outline-none">
        <div ref={pages} className="pdfViewer" />
      </div>
      {state !== "shown" && (
        <div className="absolute inset-0 flex items-center justify-center p-4 text-center font-sans text-ui">
          {asks ? (
            <form
              className="flex w-full max-w-80 flex-col items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                const entered = field.current!.value
                if (!entered) return
                // The field goes while the password is tried, and the keyboard stays in the pane.
                container.current!.focus({ preventScroll: true })
                answer.current?.(entered)
              }}
            >
              <p role="status" className="max-w-full wrap-anywhere">
                {ASKS[asks]}
              </p>
              <Input ref={field} type="password" aria-label="Password" placeholder="Password" aria-invalid={asks !== "first"} />
              <Button type="submit">Open</Button>
            </form>
          ) : (
            <p role="status" className="max-w-full wrap-anywhere select-text">
              {typeof state === "object" ? ("failed" in state ? state.failed : null) : state === "loading" && file.server !== null ? `Loading from ${file.server}…` : "Opening…"}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
