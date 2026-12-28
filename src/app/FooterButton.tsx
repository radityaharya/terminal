import type { LucideIcon } from "lucide-react"
import type { ComponentProps } from "react"
import { Button } from "@/components/ui/button"

/** In a narrow pane only its icon is left, so that every button and the message fit. */
export function FooterButton({ label, keys, icon: Icon, children, ...props }: ComponentProps<typeof Button> & { label: string; keys?: string; icon: LucideIcon }) {
  return (
    <Button size="row" aria-label={label} title={keys ? `${label} (${keys})` : label} className="max-w-full @max-[12rem]:w-8 @max-[12rem]:px-0" {...props}>
      <Icon className="hidden @max-[12rem]:block" />
      <span className="@max-[12rem]:hidden">{label}</span>
      {children}
    </Button>
  )
}
