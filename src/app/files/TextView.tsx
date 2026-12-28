import { type CSSProperties, memo, type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { FindResult } from "@/engine/types"
import type { FileRef } from "@/control/files"
import { linesOf, type Match, matchesIn } from "./text"

/** Lines are drawn in blocks, and the web view skips those out of sight. All of the text stays selectable. */
const BLOCK = 100

/** Where each file was left, for when it comes back into view. Opening it again makes a new `FileRef`. */
const places = new WeakMap<FileRef, { top: number; left: number }>()

export type TextHandle = {
  find(query: string, direction: "next" | "previous"): FindResult
  findCount(): FindResult
  endFind(): void
  selectAll(): void
  /** Scrolls as the key says, and tells whether it is a key for that. */
  scrollKey(key: string): boolean
}

type Found = { query: string; matches: Match[]; index: number }
const NONE: Found = { query: "", matches: [], index: -1 }

export function TextView({ ref, file, text, height, onClipped }: { ref: Ref<TextHandle>; file: FileRef; text: string; height: number; onClipped(clipped: boolean): void }) {
  const { lines, clipped, widest } = useMemo(() => linesOf(text), [text])
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const found = useRef(NONE)
  const [shown, setShown] = useState(NONE)
  const digits = String(lines.length).length

  const centre = (line: number) => {
    const element = scroller.current
    if (element) element.scrollTop = Math.max(0, (line - 1) * height - (element.clientHeight - height) / 2)
  }
  const show = (next: Found) => {
    found.current = next
    setShown(next)
  }
  const count = (): FindResult => ({ index: found.current.index, count: found.current.matches.length })
  useImperativeHandle(ref, () => ({
    find(query, direction) {
      const last = found.current
      const step = direction === "next" ? 1 : -1
      if (query === last.query && last.matches.length > 0) {
        const index = (last.index + step + last.matches.length) % last.matches.length
        show({ ...last, index })
        centre(last.matches[index].line + 1)
      } else {
        const matches = matchesIn(lines, query)
        // The first one from what is in sight on, so that looking doesn't jump to the top.
        const top = Math.ceil((scroller.current?.scrollTop ?? 0) / height)
        const after = matches.findIndex((match) => match.line >= top)
        const index = matches.length === 0 ? -1 : Math.max(0, after)
        show({ query, matches, index })
        const match = matches[index]
        const element = scroller.current
        if (match && element && (match.line * height < element.scrollTop || (match.line + 1) * height > element.scrollTop + element.clientHeight)) centre(match.line + 1)
      }
      return count()
    },
    findCount: count,
    endFind: () => show(NONE),
    selectAll: () => content.current && getSelection()?.selectAllChildren(content.current),
    // The keyboard is with the pane, around what scrolls.
    scrollKey(key) {
      const element = scroller.current
      if (!element) return false
      const page = element.clientHeight - height
      const by: Record<string, [left: number, top: number]> = {
        ArrowUp: [0, -height],
        ArrowDown: [0, height],
        ArrowLeft: [-height * 2, 0],
        ArrowRight: [height * 2, 0],
        PageUp: [0, -page],
        PageDown: [0, page],
        Home: [0, -element.scrollHeight],
        End: [0, element.scrollHeight],
      }
      if (!Object.hasOwn(by, key)) return false
      element.scrollBy(...by[key])
      return true
    },
  }))

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const left = places.get(file)
    if (left) {
      element.scrollTop = left.top
      element.scrollLeft = left.left
    } else centre(file.line)
  }, [file])
  // The file changed while it was being searched.
  useLayoutEffect(() => {
    const { query, index } = found.current
    if (!query) return
    const matches = matchesIn(lines, query)
    show({ query, matches, index: Math.min(index, matches.length - 1) })
  }, [lines])
  useLayoutEffect(() => onClipped(clipped), [clipped])
  // A match may be far to the side of a long line.
  useLayoutEffect(() => content.current?.querySelector("[data-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [shown])

  const marks = useMemo(() => {
    const blocks = new Map<number, (Match & { current: boolean })[]>()
    for (const [index, match] of shown.matches.entries()) {
      const at = Math.floor(match.line / BLOCK)
      const marked = { ...match, current: index === shown.index }
      const block = blocks.get(at)
      if (block) block.push(marked)
      else blocks.set(at, [marked])
    }
    return blocks
  }, [shown])

  return (
    <div
      ref={scroller}
      onScroll={({ currentTarget }) => places.set(file, { top: currentTarget.scrollTop, left: currentTarget.scrollLeft })}
      className="min-h-0 flex-1 overflow-auto"
    >
      <div ref={content} className="relative w-max min-w-full select-text" style={{ lineHeight: `${height}px` }}>
        {(file.line > 1 || file.column > 1) && file.line <= lines.length && (
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bg-current opacity-10" style={{ top: (file.line - 1) * height, height }} />
        )}
        {Array.from({ length: Math.ceil(lines.length / BLOCK) }, (_, block) => (
          <Block key={block} lines={lines} from={block * BLOCK} height={height} digits={digits} widest={widest} marks={marks.get(block)} />
        ))}
      </div>
    </div>
  )
}

const Block = memo(function Block({ lines, from, height, digits, widest, marks }: { lines: string[]; from: number; height: number; digits: number; widest: number; marks?: (Match & { current: boolean })[] }) {
  const part = lines.slice(from, from + BLOCK)
  const style: CSSProperties = { contentVisibility: "auto", containIntrinsicSize: `auto ${widest + digits + 4}ch auto ${part.length * height}px` }
  return (
    <div style={style} className="flex">
      <pre aria-hidden style={{ width: `${digits + 4}ch`, background: "var(--file-paper)" }} className="sticky left-0 z-10 shrink-0 pr-[2ch] text-right [font-family:inherit] opacity-50 select-none">
        {part.map((_, index) => from + index + 1).join("\n")}
      </pre>
      {/* Each line takes the direction of its own first strong letter. The last one ends too, or a blank one would be lost. */}
      <pre className="pr-4 text-left [font-family:inherit] [tab-size:4] [unicode-bidi:plaintext]">{marks ? marked(part, from, marks) : `${part.join("\n")}\n`}</pre>
    </div>
  )
})

function marked(part: string[], from: number, marks: (Match & { current: boolean })[]) {
  return part.map((line, index) => {
    const here = marks.filter((mark) => mark.line === from + index)
    return (
      <span key={index}>
        {here.map((mark, at) => (
          <span key={mark.from}>
            {line.slice(here[at - 1]?.to ?? 0, mark.from)}
            <mark data-current={mark.current || undefined} className="bg-(--match) text-inherit data-current:bg-(--current-match) data-current:text-(--current-text)">
              {line.slice(mark.from, mark.to)}
            </mark>
          </span>
        ))}
        {line.slice(here.at(-1)?.to ?? 0)}
        {"\n"}
      </span>
    )
  })
}
