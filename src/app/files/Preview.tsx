import { highlightCode } from "@lezer/highlight"
import { createContext, isValidElement, type ReactNode, type Ref, useContext, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import { Button } from "@/components/ui/button"
import { fileName, folderOf, type FileRef } from "@/control/files"
import type { FileRead } from "@/ipc/bindings"
import { ownPort } from "@/control/links"
import { useControl } from "../context"
import { loadable } from "../loadable"
import { previewColours } from "./highlight"
import { languageNamed } from "./language"
import { headingId, previewKind, svgAddress, targetOf } from "./links"

/** Longer documents would hold up the app. */
const MOST_SHOWN = 500_000
const MOST_COLOURED = 100_000

const Diagram = loadable("Diagrams", () => import("./Diagram"))

type About = {
  pane: string
  file: FileRef
  /** Pictures beside the document that are here already, so that typing doesn't make them blink. */
  pictures: Map<string, string>
}
const Context = createContext<About>(null!)

/** Those from the web stay, once asked for. */
const fetched = new Map<string, string>()

const addressOf = (read: FileRead) =>
  read.type === "picture" ? `data:${read.mime};base64,${read.data}` : read.type === "text" && /<svg[\s>]/.test(read.text) ? svgAddress(read.text) : null

function Picture({ src, alt }: { src?: string; alt?: string }) {
  const control = useControl()
  const { file, pictures } = useContext(Context)
  const target = targetOf(src ?? "", folderOf(file.path) ?? "/")
  const key = target.type === "web" ? target.url : target.type === "file" ? target.path : ""
  const [, setTimes] = useState(0)
  const [state, setState] = useState<{ key: string; problem?: string; loading?: boolean }>({ key })
  const current = state.key === key ? state : { key }
  const kept = target.type === "web" ? fetched : pictures
  const address = kept.get(key)
  const take = (read: Promise<Awaited<ReturnType<typeof control.fetchPicture>>>) =>
    void read.then((result) => {
      const made = result.ok ? addressOf(result.value) : null
      if (made) kept.set(key, made)
      setState({ key, problem: made ? undefined : !result.ok ? result.error.message : result.value.type === "refused" ? result.value.reason : result.value.type === "missing" ? "It isn’t there." : "It isn’t a picture." })
      setTimes((times) => times + 1)
    })
  // What a server calls its own is not to be asked of this computer.
  const unreachable = file.server !== null && target.type === "web" && ownPort(target.url) !== null
  // One beside the document comes at once. One from the web waits for a click.
  useEffect(() => {
    if (target.type === "file" && !pictures.has(key)) take(control.readBeside(file.id, key))
    // Again over a new connection, if it was lost before.
  }, [key, file.machine, file.offline])

  if (address) return <img src={address} alt={alt ?? ""} className="inline max-w-full" />
  const name = alt || (target.type === "file" ? fileName(target.path) : "Picture")
  if (unreachable) return <span className="text-muted-foreground">{name}: its address is one of the server’s own, so it isn’t loaded.</span>
  if (target.type === "web") {
    return (
      <span className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-1 text-muted-foreground" title={target.url}>
        <span className="min-w-0 wrap-anywhere">
          {alt ? `${alt}: picture` : "Picture"} from {hostOf(target.url)}
          {current.problem && ` · ${current.problem}`}
        </span>
        <Button
          variant="ghost"
          size="row"
          disabled={current.loading}
          onClick={(event) => {
            event.stopPropagation()
            setState({ key, loading: true })
            take(control.fetchPicture(target.url))
          }}
        >
          {current.loading ? "Loading…" : "Load"}
        </Button>
      </span>
    )
  }
  return <span className="text-muted-foreground">{current.problem ? `${name}: ${current.problem}` : file.server === null ? name : `${name}: loading…`}</span>
}

function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** Without an address of its own, so that only a click in the app can follow it. */
function Link({ href, children, id }: { href?: string; children?: ReactNode; id?: string }) {
  const control = useControl()
  const { pane, file } = useContext(Context)
  const target = targetOf(href ?? "", folderOf(file.path) ?? "/")
  if (target.type === "none") return <span id={id}>{children}</span>
  const follow = (from: HTMLElement) => {
    if (target.type === "web") void control.openLinkFrom(pane, target.url).then((result) => control.report(result))
    else if (target.type === "file") control.report(control.openFile(target.path, { from: pane, line: target.line }))
    else {
      const all = [...(from.closest("[data-preview]")?.querySelectorAll("[id]") ?? [])]
      all.find((each) => each.id === target.id || each.id === headingId(target.id))?.scrollIntoView({ block: "start" })
    }
  }
  return (
    <span
      id={id}
      role="link"
      tabIndex={0}
      title={target.type === "web" ? target.url : target.type === "file" ? target.path : undefined}
      onClick={(event) => follow(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return
        event.preventDefault()
        follow(event.currentTarget)
      }}
      className="cursor-pointer text-brand-text underline underline-offset-2"
    >
      {children}
    </span>
  )
}

function Code({ children }: { children?: ReactNode }) {
  const props = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : undefined
  const language = /language-(\S+)/.exec(props?.className ?? "")?.[1]
  const code = String(props?.children ?? "").replace(/\n$/, "")
  if (language === "mermaid") return <Diagram.View source={code} />
  return <Coloured code={code} language={language} />
}

function Coloured({ code, language }: { code: string; language?: string }) {
  const [parts, setParts] = useState<{ code: string; nodes: ReactNode[] }>()
  useEffect(() => {
    const description = language && code.length <= MOST_COLOURED ? languageNamed(language) : null
    if (!description) return setParts(undefined)
    let wanted = true
    void description.load().then(
      ({ language }) => {
        if (!wanted) return
        const nodes: ReactNode[] = []
        highlightCode(
          code,
          language.parser.parse(code),
          previewColours,
          (text, name) => nodes.push(name ? <span key={nodes.length} className={name}>{text}</span> : text),
          () => nodes.push("\n"),
        )
        setParts({ code, nodes })
      },
      () => {},
    )
    return () => {
      wanted = false
    }
  }, [code, language])
  return (
    <pre dir="ltr" className="overflow-x-auto rounded-lg bg-current/5 p-3 font-mono text-(length:--code) whitespace-pre">
      <code>{parts?.code === code ? parts.nodes : code}</code>
    </pre>
  )
}

const textOf = (node: ReactNode): string =>
  typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : ""

const heading = (Level: "h1" | "h2" | "h3" | "h4" | "h5" | "h6", look: string) =>
  function Heading({ children, id, className }: { children?: ReactNode; id?: string; className?: string }) {
    return (
      <Level id={id ?? headingId(textOf(children))} dir="auto" className={className ?? `mt-2 font-semibold first:mt-0 ${look}`}>
        {children}
      </Level>
    )
  }

const COMPONENTS: Components = {
  h1: heading("h1", "border-b pb-1 text-[1.6em]"),
  h2: heading("h2", "border-b pb-1 text-[1.35em]"),
  h3: heading("h3", "text-[1.15em]"),
  h4: heading("h4", ""),
  h5: heading("h5", ""),
  h6: heading("h6", "text-muted-foreground"),
  p: ({ children }) => <p dir="auto">{children}</p>,
  ul: ({ children, className }) => <ul className={`flex flex-col gap-1 ${className?.includes("task") ? "pl-1" : "list-disc pl-6"}`}>{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="flex list-decimal flex-col gap-1 pl-6">
      {children}
    </ol>
  ),
  li: ({ children, id, className }) => (
    <li id={id} dir="auto" className={className?.includes("task") ? "list-none" : undefined}>
      {children}
    </li>
  ),
  code: ({ children }) => <code className="rounded-sm bg-current/5 px-1 font-mono text-(length:--code)">{children}</code>,
  pre: Code,
  blockquote: ({ children }) => <blockquote className="flex flex-col gap-3 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr />,
  table: ({ children }) => (
    <div className="overflow-x-auto wrap-normal">
      <table className="border-collapse">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th dir="auto" style={style} className="border px-3 py-1 font-semibold">
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td dir="auto" style={style} className="border px-3 py-1 align-top">
      {children}
    </td>
  ),
  img: ({ src, alt }) => <Picture src={typeof src === "string" ? src : undefined} alt={alt} />,
  a: Link,
}
const PLUGINS = [remarkGfm]

/** The text once typing pauses. */
function useSettled(text: { toString(): string; length: number }) {
  const [settled, setSettled] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), text.length > 50_000 ? 500 : 150)
    return () => clearTimeout(timer)
  }, [text])
  return settled
}

/** Where each file's preview was left. */
const places = new Map<string, number>()

type Props = {
  ref: Ref<HTMLDivElement>
  pane: string
  file: FileRef
  text: { toString(): string; length: number }
}

export default function Preview({ ref, pane, file, text }: Props) {
  const settled = useDeferredValue(useSettled(text))
  const scroller = useRef<HTMLDivElement | null>(null)
  const [pictures] = useState(() => new Map<string, string>())
  useLayoutEffect(() => {
    const at = scroller.current!
    at.scrollTop = places.get(file.id) ?? 0
    return () => void places.set(file.id, at.scrollTop)
  }, [file.id])
  const kind = previewKind(file.path)
  return (
    <div
      ref={(element) => {
        scroller.current = element
        if (typeof ref === "function") ref(element)
        else if (ref) ref.current = element
      }}
      data-preview
      tabIndex={-1}
      className="min-h-0 flex-1 overflow-auto px-4 py-3 outline-none select-text"
    >
      {kind === "svg" ? (
        <img src={svgAddress(settled.toString())} alt={fileName(file.path)} className="mx-auto max-h-full max-w-full" />
      ) : settled.length > MOST_SHOWN ? (
        <p className="text-muted-foreground">This file is too long to preview.</p>
      ) : (
        <Context.Provider value={{ pane, file, pictures }}>
          <article className="mx-auto flex max-w-[80ch] flex-col gap-3 wrap-anywhere">
            <Markdown remarkPlugins={PLUGINS} components={COMPONENTS}>
              {settled.toString()}
            </Markdown>
          </article>
        </Context.Provider>
      )}
    </div>
  )
}
