import { createContext, useContext } from "react"
import { useStore } from "zustand"
import type { ActionId } from "@/control/actions"
import { keysOf } from "@/control/actions"
import type { Control } from "@/control/control"
import type { AppState } from "@/control/store"

const ControlContext = createContext<Control | null>(null)

export const ControlProvider = ControlContext.Provider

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
