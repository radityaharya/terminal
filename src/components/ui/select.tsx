import { Select } from "@base-ui/react/select"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

type Props<T> = {
  id?: string
  value: T
  options: { value: T; label: string }[]
  onChange(value: T): void
  className?: string
}

export function Choice<T extends string | number>({ id, value, options, onChange, className }: Props<T>) {
  return (
    <Select.Root items={options} value={value} onValueChange={(next) => next !== null && onChange(next)}>
      <Select.Trigger
        id={id}
        title={options.find((option) => option.value === value)?.label}
        className={cn(
          "flex h-9 w-52 min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-left text-ui transition-colors hover:bg-hover",
          className,
        )}
      >
        <Select.Value className="truncate" />
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <Select.Popup className="max-h-(--available-height) max-w-(--available-width) min-w-(--anchor-width) animate-enter overflow-y-auto rounded-xl bg-card p-menu shadow-float outline-none">
            <Select.List>
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  className="flex h-9 items-center justify-between gap-5 rounded-md px-2 text-ui outline-none data-highlighted:bg-hover"
                >
                  <Select.ItemText className="truncate" title={option.label}>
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
}
