import type { ReactNode } from "react"

type Props = { title: string; /** For the main sheet, where nothing else is on screen. */ large?: boolean; detail?: ReactNode; children?: ReactNode }

/** Says where things stand when there is nothing to show, and what to do next. */
export const EmptyState = ({ title, large, detail, children }: Props) => (
  <div className="m-auto flex flex-col items-center gap-4 p-5 text-center">
    <div>
      {large ? <h1 className="font-display text-sub">{title}</h1> : <p className="text-ui wrap-anywhere">{title}</p>}
      {detail && <p className="mt-1 text-caption text-muted-foreground">{detail}</p>}
    </div>
    {children && <div className="flex flex-wrap justify-center gap-2">{children}</div>}
  </div>
)
