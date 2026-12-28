import { Select } from "@base-ui/react/select"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { Input } from "./input"

type Props<T> = {
  id?: string
  value: T
  /** With a font, the label is written in it. */
  options: { value: T; label: string; font?: string }[]
  onChange(value: T): void
  className?: string
  /** What the field to search with says. For long lists. */
  search?: string
}

export function Choice<T extends string | number>({ id, value, options, onChange, className, search }: Props<T>) {
  const select = (
    <Select.Root items={options} value={value} onValueChange={(next) => next !== null && onChange(next)}>
      <Select.Trigger
        id={id}
        title={options.find((option) => option.value === value)?.label}
        className={cn(
          "flex h-9 w-52 min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-left text-ui transition-colors hover:bg-hover",
          className,
        )}
      >
        <Select.Value dir="auto" className="truncate" />
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Select.Trigger>
      <Select.Portal>
        {/* With a search it keeps its full height while the box in it shrinks, so the box never changes sides. The field stays next to the button. */}
        <Select.Positioner
          sideOffset={4}
          alignItemWithTrigger={false}
          className={cn("z-50", search && "pointer-events-none flex h-(--available-height) max-h-80 flex-col data-[side=top]:justify-end")}
        >
          <Select.Popup
            className={cn(
              "max-w-(--available-width) animate-enter rounded-xl bg-card p-menu shadow-float outline-none",
              search ? "pointer-events-auto flex max-h-full w-(--anchor-width) flex-col gap-2 data-[side=top]:flex-col-reverse" : "soft-edges max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto [--above:6px] [--below:6px] [--under:var(--card)]",
            )}
          >
            {search && (
              <>
                <Select.Input render={<Input className="shrink-0" />} aria-label={search} placeholder={search} />
                <Select.Empty className="px-2 py-1 text-ui text-muted-foreground">Nothing matches.</Select.Empty>
              </>
            )}
            <Select.List className={cn(search && "soft-edges min-h-0 overflow-y-auto [--under:var(--card)] empty:hidden")}>
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  className={cn(
                    "flex h-9 items-center justify-between gap-5 rounded-md px-2 text-ui outline-none data-highlighted:bg-hover",
                    // Fonts load only for the rows in view.
                    option.font && "[content-visibility:auto]",
                  )}
                >
                  <Select.ItemText dir="auto" className="truncate" style={{ fontFamily: option.font }} title={option.label}>
                    {option.label}
                  </Select.ItemText>
                  <Select.ItemIndicator>
                    <Check className="size-4" />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
  return search ? <Select.FilterProvider autoHighlight>{select}</Select.FilterProvider> : select
}
