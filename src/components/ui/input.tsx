import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

export function Input({ className, ...props }: InputPrimitive.Props) {
  return (
    <InputPrimitive
      spellCheck={false}
      autoComplete="off"
      className={cn(
        "h-8 w-full min-w-0 rounded-sm border border-input bg-card px-2.5 text-label outline-none transition-shadow select-text placeholder:text-muted-foreground focus:border-ring focus:ring-3 focus:ring-brand-halo aria-invalid:border-destructive-text disabled:opacity-50",
        className,
      )}
      {...props}
    />
  )
}
