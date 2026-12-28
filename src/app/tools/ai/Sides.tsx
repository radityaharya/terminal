import { type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { useRoom } from "../room"

type Props = {
  /** The list of conversations, where there is one. */
  conversations?: ReactNode
  commands: ReactNode
  /** How many commands there are. */
  count: number
  /** The conversation itself, which stays where it is in every width. */
  children: ReactNode
}

/**
 * What stands beside the conversation when there is room: one column with a switch on top, and from 1080px
 * the conversations on the left and the commands on the right.
 */
export function Sides({ conversations, commands, count, children }: Props) {
  const wide = useRoom().width === "wide"
  const [tab, setTab] = useState<"conversations" | "commands">("conversations")
  const sides = useRef<HTMLDivElement>(null)
  const hadKeys = useRef(false)
  // A column that goes away mustn't take the keyboard with it.
  useLayoutEffect(() => {
    if (hadKeys.current && document.activeElement === document.body) sides.current?.querySelector<HTMLElement>("[data-message]")?.focus()
  }, [wide])
  const TABS = [
    { value: "conversations", label: "Conversations" },
    { value: "commands", label: count ? `Commands ${count}` : "Commands" },
  ] as const
  return (
    <div
      ref={sides}
      className="@container flex min-h-0 flex-1"
      onFocus={() => (hadKeys.current = true)}
      onBlur={({ currentTarget, relatedTarget }) => relatedTarget && !currentTarget.contains(relatedTarget) && (hadKeys.current = false)}
    >
      {wide && conversations && (
        <div className="flex w-60 shrink-0 flex-col border-r @min-[1080px]:contents">
          <div role="group" aria-label="Beside the conversation" className="flex shrink-0 gap-1 p-2 pb-0 @min-[1080px]:hidden">
            {TABS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={tab === value}
                // The keyboard stays where it is.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setTab(value)}
                className={cn("h-8 flex-1 rounded-md text-label text-muted-foreground transition-colors hover:text-foreground", tab === value && "bg-muted text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
          {/* The column with the keyboard is the one that stays when there is room for one only. */}
          <section aria-label="Conversations" onFocus={() => setTab("conversations")} className={cn("flex min-h-0 flex-1 flex-col @min-[1080px]:flex @min-[1080px]:w-60 @min-[1080px]:flex-none @min-[1080px]:border-r", tab !== "conversations" && "hidden")}>
            <h3 className="hidden px-4 pt-3 text-label @min-[1080px]:block">Conversations</h3>
            {conversations}
          </section>
          <section aria-label="Commands" onFocus={() => setTab("commands")} className={cn("flex min-h-0 flex-1 flex-col @min-[1080px]:order-last @min-[1080px]:flex @min-[1080px]:w-80 @min-[1080px]:flex-none @min-[1080px]:border-l", tab !== "commands" && "hidden")}>
            <h3 className="hidden px-4 pt-3 text-label @min-[1080px]:block">Commands</h3>
            {commands}
          </section>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      {wide && !conversations && (
        <section aria-label="Commands" className="flex w-72 shrink-0 flex-col border-l @min-[1080px]:w-80">
          <h3 className="px-4 pt-3 text-label">Commands</h3>
          {commands}
        </section>
      )}
    </div>
  )
}
