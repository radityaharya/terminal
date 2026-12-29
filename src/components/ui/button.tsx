import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 text-label whitespace-nowrap transition-[color,background-color,border-color,opacity,scale] motion-safe:active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:opacity-90 disabled:bg-muted disabled:text-muted-foreground/70 disabled:opacity-100 data-disabled:bg-muted data-disabled:text-muted-foreground/70 data-disabled:opacity-100",
        brand: "bg-brand text-brand-foreground hover:opacity-90",
        outline: "border border-input hover:bg-hover",
        ghost: "text-muted-foreground hover:bg-hover hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground",
        destructive: "bg-destructive text-[#fff] hover:opacity-90",
      },
      size: {
        default: "h-9 rounded-md px-4 pointer-coarse:h-11",
        row: "h-8 rounded-sm px-3 pointer-coarse:h-11",
        icon: "size-8 rounded-sm pointer-coarse:size-11",
        mini: "size-mini rounded-mini",
      },
    },
    // These are tabs and rows, which stay where they are.
    compoundVariants: [{ variant: "ghost", size: "row", className: "motion-safe:active:scale-100" }],
    defaultVariants: { variant: "default", size: "default" },
  },
)

export function Button({
  className,
  variant,
  size,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return <ButtonPrimitive className={cn(buttonVariants({ variant, size }), className)} {...props} />
}
