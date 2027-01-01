import { Activity, Container, PanelsRightBottom, Plus, Settings2, Sparkles, X } from "lucide-react"
import type { ReactNode } from "react"
import { paneIds } from "@/control/layout"
import type { ToolId } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "../context"
import { useZellij } from "../tools/ToolRail"
import { useBack } from "./back"
import { Sheet } from "./Sheet"

const Row = ({ icon, label, onClick, destructive }: { icon: ReactNode; label: string; onClick(): void; destructive?: boolean }) => (
  <button type="button" onClick={onClick} className={cn("flex h-13 w-full items-center gap-4 rounded-xl px-4 text-left text-ui active:bg-hover [&_svg]:size-5 [&_svg]:text-muted-foreground", destructive && "text-destructive-text [&_svg]:text-destructive-text")}>
    {icon}
    {label}
  </button>
)

export function PhoneMenu({ onClose }: { onClose(): void }) {
  const control = useControl()
  const tab = useApp((state) => state.tabs.find((other) => other.id === state.activeTab))
  const tool = useApp((state) => state.tool)
  const zellij = useZellij()
  useBack(true, onClose)
  const choose = (run: () => void) => () => {
    onClose()
    run()
  }
  const tools: [ToolId, string, ReactNode][] = [
    ["ai", "AI", <Sparkles />],
    ["docker", "Docker", <Container />],
    ["monitor", "Monitor", <Activity />],
    ...(zellij ? [["zellij", "Zellij", <PanelsRightBottom />] as [ToolId, string, ReactNode]] : []),
  ]
  return (
    <Sheet label="Menu" onClose={onClose}>
      <div className="min-h-0 overflow-y-auto px-2 pt-1 pb-3">
        <Row icon={<Plus />} label="New tab" onClick={choose(() => control.openSwitcher())} />
        {tools.map(([id, name, icon]) => (
          <Row key={id} icon={icon} label={tool === id ? `Close ${name}` : name} onClick={choose(() => control.toggleTool(id))} />
        ))}
        <Row icon={<Settings2 />} label="Settings" onClick={choose(() => control.openSettingsIndex())} />
        {tab && paneIds(tab.root).length > 0 && (
          <>
            <div className="mx-4 my-1 h-px bg-border" />
            <Row destructive icon={<X />} label="Close tab" onClick={choose(() => void control.closeTab(tab.id).then((result) => control.report(result)))} />
          </>
        )}
      </div>
    </Sheet>
  )
}
