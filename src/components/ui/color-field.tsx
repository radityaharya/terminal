import { Popover } from "@base-ui/react/popover"
import { Circle } from "lucide-react"
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject, useState } from "react"
import { hexOf, type Hsv, hsvOf } from "@/lib/color"
import { cn } from "@/lib/utils"
import { isColor } from "@/theme/theme"
import { Input } from "./input"

export const Swatch = ({ color, className }: { color: string; className?: string }) => <Circle aria-hidden fill={color} className={cn("size-4 shrink-0 text-input", className)} />

/** The picker's height with the space around it. */
const PICKER_ROOM = 246

type FieldProps = { label: string; value: string; onChange(color: string): void; /** What shows the colour in use, above this field. The picker stays below it. */ preview?: RefObject<HTMLElement | null> }

/** A colour with its name, and a picker behind it. */
export function ColorField({ label, value, onChange, preview }: FieldProps) {
  const [open, setOpen] = useState(false)
  const [top, setTop] = useState(0)
  return (
    <div className="flex h-10 min-w-0 items-center justify-between gap-2 border-b">
      <span className="min-w-0 truncate text-ui" title={label}>
        {label}
      </span>
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          if (next) setTop(Math.min(preview?.current?.getBoundingClientRect().bottom ?? 0, window.innerHeight - PICKER_ROOM))
          setOpen(next)
        }}
      >
        <Popover.Trigger
          aria-label={`${label}: ${value}`}
          className="flex h-8 shrink-0 items-center gap-2 rounded-sm px-2 font-mono text-meta text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:-outline-offset-2 data-popup-open:bg-muted data-popup-open:text-foreground"
        >
          <span aria-hidden data-sample style={{ background: value }} className="size-6 shrink-0 rounded-xs border border-input" />
          {value}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            collisionBoundary={{ x: 0, y: top, width: window.innerWidth, height: window.innerHeight - top }}
            className="z-50"
          >
            <Popover.Popup aria-label={label} className="flex w-60 animate-enter flex-col gap-3 rounded-xl bg-card p-3 shadow-float outline-none">
              <Picker value={value} onChange={onChange} onDone={() => setOpen(false)} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  )
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))
const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }

function Picker({ value, onChange, onDone }: { value: string; onChange(color: string): void; onDone(): void }) {
  // Kept beside the colour, because grey and black have no hue of their own to come back to.
  const [picked, setPicked] = useState<Hsv>(() => hsvOf(value))
  const [typed, setTyped] = useState<string | null>(null)
  const hsv = hexOf(picked) === value ? picked : { ...hsvOf(value), ...(hsvOf(value).s === 0 && { h: picked.h }) }
  const pick = (change: Partial<Hsv>) => {
    const next = { ...hsv, ...change }
    setPicked(next)
    setTyped(null)
    onChange(hexOf(next))
  }
  const hash = (text: string) => (text.startsWith("#") ? text : `#${text}`)
  return (
    <>
      <Area
        label="Shade"
        text={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        x={hsv.s}
        y={hsv.v}
        className="h-32 rounded-sm"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}
        onMove={(s, v) => pick({ s, v })}
      />
      <Area
        label="Hue"
        text={`${Math.round(hsv.h)} degrees`}
        x={hsv.h / 360}
        className="h-4 rounded-full"
        style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
        onMove={(x) => pick({ h: Math.min(359.9, x * 360) })}
      />
      <Input
        aria-label="Hex colour"
        value={typed ?? value}
        maxLength={7}
        aria-invalid={typed !== null && !isColor(hash(typed))}
        onChange={(event) => {
          const text = event.target.value.trim()
          setTyped(text)
          if (isColor(hash(text))) onChange(hash(text).toLowerCase())
        }}
        onBlur={() => setTyped(null)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return
          // Otherwise the same press opens it again from the button that gets the focus.
          event.preventDefault()
          if (typed === null || isColor(hash(typed))) onDone()
        }}
        className="font-mono text-meta"
      />
    </>
  )
}

type AreaProps = { label: string; text: string; x: number; y?: number; className: string; style: CSSProperties; onMove(x: number, y: number): void }

/** A surface to drag a point on, along one axis or two. */
function Area({ label, text, x, y, className, style, onMove }: AreaProps) {
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    onMove(clamp((event.clientX - box.left) / box.width), clamp(1 - (event.clientY - box.top) / box.height))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEPS[event.key]
    if (!step) return
    event.preventDefault()
    const size = event.shiftKey ? 0.1 : 0.01
    onMove(clamp(x + step[0] * size + (y === undefined ? step[1] * size : 0)), clamp((y ?? 0) + step[1] * size))
  }
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(x * 100)}
      aria-valuetext={text}
      style={style}
      className={cn("relative shrink-0 touch-none", className)}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        move(event)
      }}
      onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && move(event)}
      onKeyDown={onKeyDown}
    >
      <span
        style={{ left: `${x * 100}%`, top: y === undefined ? "50%" : `${(1 - y) * 100}%` }}
        className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-[#fff] shadow-[0_0_0_1px_#16140f]"
      />
    </div>
  )
}
