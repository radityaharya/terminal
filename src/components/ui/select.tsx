import { Select } from "@base-ui/react/select"
import { cn } from "cn"
import { Check, ChevronDown } from "lucide-react"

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
        className={cn(
          "flex h-8 w-52 min-w-0 items-center justify-between gap-2 rounded-sm border border-input bg-card pr-2 pl-2.5 text-left text-label transition-colors hover:bg-hover",
          className,
        )}
      >
        <Select.Value className="truncate" />
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <Select.Popup className="max-h-(--available-height) min-w-(--anchor-width) animate-enter overflow-y-auto rounded-xl bg-card p-1.5 shadow-float outline-none">
            <Select.List>
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  className="flex h-9 items-center justify-between gap-6 rounded-md px-2.5 text-label outline-none data-highlighted:bg-hover data-selected:font-medium"
                >
                  <Select.ItemText>{option.label}</Select.ItemText>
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
