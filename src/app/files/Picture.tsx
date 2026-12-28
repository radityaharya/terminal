import { useState } from "react"
import { cn } from "@/lib/utils"

type Props = { mime: string; data: string; name: string; onSize(size: string): void }

/** Fitted into the pane, or at its own size after a click. */
export function Picture({ mime, data, name, onSize }: Props) {
  const [whole, setWhole] = useState(false)
  const [broken, setBroken] = useState(false)
  if (broken) return <p className="m-auto p-4 text-center font-sans text-ui">This picture can’t be shown. It may be damaged.</p>
  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-4">
      <button type="button" aria-pressed={whole} title={whole ? "Fit to the pane" : "Show at its own size"} onClick={() => setWhole(!whole)} className={cn("m-auto flex items-center justify-center", whole ? "shrink-0" : "size-full min-h-0 min-w-0")}>
        <img
          src={`data:${mime};base64,${data}`}
          alt={name}
          draggable={false}
          onLoad={({ currentTarget }) => onSize(`${currentTarget.naturalWidth} × ${currentTarget.naturalHeight}`)}
          onError={() => setBroken(true)}
          className={whole ? "max-w-none" : "max-h-full max-w-full object-contain"}
        />
      </button>
    </div>
  )
}
