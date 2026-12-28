import { Switch as SwitchPrimitive } from "@base-ui/react/switch"

export function Switch(props: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-input bg-muted px-0.5 transition-colors data-checked:border-primary data-checked:bg-primary after:absolute after:-inset-2 data-disabled:opacity-50"
      {...props}
    >
      <SwitchPrimitive.Thumb className="size-3.5 rounded-full bg-input transition-transform data-checked:translate-x-4 data-checked:bg-brand-on-primary" />
    </SwitchPrimitive.Root>
  )
}
