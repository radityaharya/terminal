import { Fragment } from "react"
import { cn } from "@/lib/utils"

const SYMBOLS: Record<string, string> = { Left: "←", Right: "→", Up: "↑", Down: "↓", "Shift+\\": "|" }

export const readable = (press: string) => {
  for (const [name, symbol] of Object.entries(SYMBOLS)) {
    if (press === name) return symbol
    if (press.endsWith(`+${name}`)) return press.slice(0, -name.length).replaceAll("+", " ") + symbol
  }
  return press.replace(/\+(?=.)/g, " ")
}

/** Shows a shortcut; the presses of a sequence follow each other. */
export function Kbd({ keys, className }: { keys: string; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-caption text-muted-foreground", className)}>
      {keys.split(" ").map((press, index) => (
        <Fragment key={index}>
          {index > 0 && "then"}
          <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-xs border bg-card px-1 font-sans text-key tabular-nums whitespace-nowrap">{readable(press)}</kbd>
        </Fragment>
      ))}
    </span>
  )
}
