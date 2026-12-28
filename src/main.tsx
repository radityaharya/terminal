import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { listen } from "@tauri-apps/api/event"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { AgentChats } from "@/ai/chats"
import { Conversations } from "@/ai/conversations"
import { App } from "@/app/App"
import { AgentChatsProvider, ControlProvider, ConversationsProvider } from "@/app/context"
import { listenForShortcuts } from "@/app/keyboard"
import { Control } from "@/control/control"
import { createAppStore } from "@/control/store"
import { ghosttyEngine } from "@/engine/ghostty"
import { tauriBackend } from "@/ipc/backend"
import type { CommandLine, Current, SyncStatus } from "@/ipc/bindings"
import "./styles.css"

const control = new Control(createAppStore(), tauriBackend, ghosttyEngine(tauriBackend))
const conversations = new Conversations(control, tauriBackend)
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })

listenForShortcuts(control)
void listen("close-requested", () => void control.quit().then((result) => control.report(result)))
void listen<boolean>("system-theme", ({ payload }) => control.setSystemDark(payload))
void listen<CommandLine | null>("opened-again", ({ payload }) => {
  control.showTerminal()
  control.openFromOutside(payload ?? {})
})

void listen<Current>("settings-changed", ({ payload }) => control.settingsArrived(payload))
void listen<SyncStatus>("sync-status", ({ payload }) => control.syncChanged(payload))

// The web view's own menu offers page actions that make no sense here.
window.addEventListener("contextmenu", (event) => {
  if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.preventDefault()
})

const agents = new AgentChats(control, tauriBackend)

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <ControlProvider value={control}>
        <ConversationsProvider value={conversations}>
          <AgentChatsProvider value={agents}>
            <App />
          </AgentChatsProvider>
        </ConversationsProvider>
      </ControlProvider>
    </QueryClientProvider>
  </StrictMode>,
)

control.load().catch((error) => {
  document.body.textContent = `Terminal couldn’t load: ${error}`
})
