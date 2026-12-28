import { Check, Copy, TextCursorInput } from "lucide-react"
import { isValidElement, type ReactNode, useRef, useState } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import { useStore } from "zustand"
import { Button } from "@/components/ui/button"
import { useAssistant, useControl } from "../../context"

const MARKDOWN: Components = {
  h1: ({ children }) => <p className="font-medium">{children}</p>,
  h2: ({ children }) => <p className="font-medium">{children}</p>,
  h3: ({ children }) => <p className="font-medium">{children}</p>,
  h4: ({ children }) => <p className="font-medium">{children}</p>,
  ul: ({ children }) => <ul className="flex list-disc flex-col gap-1 pl-5">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="flex list-decimal flex-col gap-1 pl-5">
      {children}
    </ol>
  ),
  code: ({ children }) => <code className="font-mono text-meta">{children}</code>,
  pre: ({ children }) => <Code>{children}</Code>,
  blockquote: ({ children }) => <blockquote className="border-l pl-3 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr />,
  table: ({ children }) => (
    <div className="overflow-x-auto wrap-normal">
      <table className="text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b py-1 pr-4 font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b py-1 pr-4 align-top">{children}</td>,
  // Loading one would tell its server that the reply was read.
  img: ({ alt }) => <span className="text-muted-foreground">{alt || "An image"}</span>,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
}
const PLUGINS = [remarkGfm]

/** Code in another language, or a recorded session, means nothing at a prompt. */
function isForShell(code: ReactNode): boolean {
  const language = isValidElement<{ className?: string }>(code) ? /language-(\S+)/.exec(code.props.className ?? "")?.[1] : undefined
  return language === undefined || ["bash", "sh", "zsh", "shell"].includes(language)
}

function Code({ children }: { children?: ReactNode }) {
  const control = useControl()
  const assistant = useAssistant()
  // Half a command may still be on its way.
  const running = useStore(assistant.store, (state) => state.running)
  const put = async () => {
    const result = await assistant.putAtPrompt(code.current?.textContent ?? "")
    if (result.ok) control.showTerminal()
    else control.notify(result.error.message, result.error.code === "failed" ? "error" : "plain")
  }
  const code = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    // Without the last line break, which would run a command as soon as it is pasted.
    const result = await control.copyText(code.current?.textContent?.trimEnd() ?? "")
    control.report(result)
    setCopied(result.ok)
  }
  const name = copied ? "Copied" : "Copy"
  return (
    <div className="flex items-start rounded-lg bg-muted">
      <pre ref={code} className="min-w-0 flex-1 py-3 pl-3 font-mono text-meta whitespace-pre-wrap">
        {children}
      </pre>
      <div className="flex gap-1 p-2.25">
        {isForShell(children) && (
          <Button
            variant="ghost"
            size="mini"
            aria-label="Put at the prompt"
            title="Put at the prompt, without running it"
            disabled={running}
            // The second click of a double click would put it there twice.
            onClick={({ detail }) => detail < 2 && void put()}
            // On release, as the terminal gets the keyboard and a held Enter would run it there.
            onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
            onKeyUp={(event) => event.key === "Enter" && void put()}
          >
            <TextCursorInput />
          </Button>
        )}
        <Button variant="ghost" size="mini" aria-label={name} title={name} onClick={copy} onMouseLeave={() => setCopied(false)} onBlur={() => setCopied(false)}>
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
    </div>
  )
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const control = useControl()
  return (
    <a
      href={href}
      title={href}
      onClick={(event) => {
        event.preventDefault()
        if (href) void control.openLink(href).then((result) => control.report(result))
      }}
      className="text-brand-text underline underline-offset-2"
    >
      {children}
    </a>
  )
}

export const Reply = ({ text }: { text: string }) => (
  <div className="flex flex-col gap-2 text-ui wrap-anywhere">
    <Markdown remarkPlugins={PLUGINS} components={MARKDOWN}>
      {text}
    </Markdown>
  </div>
)

export const Exact = ({ text }: { text: string }) => (
  <pre className="max-h-60 overflow-auto rounded-sm bg-muted p-2 font-mono text-meta wrap-anywhere whitespace-pre-wrap">{text}</pre>
)
