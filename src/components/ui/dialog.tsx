import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** The shared look of dialogs; Dialog and AlertDialog only differ in how they close. */
export const backdropClass = "fixed inset-0 z-50 bg-scrim"

export const dialogClass = (className?: string) =>
  cn(
    "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-40px)] max-w-[calc(100vw-40px)] -translate-1/2 animate-enter flex-col overflow-hidden rounded-2xl bg-card shadow-float outline-none",
    className,
  )

export const dialogTitleClass = "font-display text-sub"

/** The scrollbar's 8px are part of the 20px on the right, so fields end where the buttons below do. */
export const DialogBody = ({ children }: { children: ReactNode }) => <div className="soft-edges min-h-0 overflow-y-scroll py-5 pr-3 pl-5 [--above:20px] [--below:20px] [--under:var(--card)]">{children}</div>

export const DialogFooter = ({ children }: { children: ReactNode }) => (
  <div className="flex shrink-0 justify-end gap-2 border-t px-5 py-4">{children}</div>
)
