import { createContext, useContext } from "react"
import { useStore } from "zustand"
import type { ActionId } from "@/control/actions"
import { keysOf } from "@/control/actions"
import type { Assistant } from "@/ai/assistant"
import type { AgentChats } from "@/ai/chats"
import type { Control } from "@/control/control"
import type { AppState } from "@/control/store"

const ControlContext = createContext<Control | null>(null)

export const ControlProvider = ControlContext.Provider

const AssistantContext = createContext<Assistant | null>(null)

export const AssistantProvider = AssistantContext.Provider

export function useAssistant(): Assistant {
  const assistant = useContext(AssistantContext)
  if (!assistant) throw new Error("AssistantProvider is missing")
  return assistant
}

const AgentChatsContext = createContext<AgentChats | null>(null)

export const AgentChatsProvider = AgentChatsContext.Provider

export function useAgentChats(): AgentChats {
  const chats = useContext(AgentChatsContext)
  if (!chats) throw new Error("AgentChatsProvider is missing")
  return chats
}

export function useControl(): Control {
  const control = useContext(ControlContext)
  if (!control) throw new Error("ControlProvider is missing")
  return control
}

export function useApp<T>(select: (state: AppState) => T): T {
  return useStore(useControl().store, select)
}

/** The first shortcut of an action, for hints. */
export const useKeys = (id: ActionId): string | undefined => useApp((state) => keysOf(id, state.settings)[0])
