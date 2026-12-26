import { Fragment } from "react"
import { cn } from "cn"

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
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground", className)}>
      {keys.split(" ").map((press, index) => (
        <Fragment key={index}>
          {index > 0 && "then"}
          <kbd className="rounded-xs border bg-card px-1.5 font-mono text-key font-medium whitespace-nowrap">{readable(press)}</kbd>
        </Fragment>
      ))}
    </span>
  )
}
