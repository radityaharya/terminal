import { useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useApp, useControl } from "../context"
import { wholeAddress } from "./address"
import { useLeaving } from "./SettingsView"

export const FieldRow = ({ id, label, detail, children }: { id: string; label: string; detail: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2 border-b py-4 last:border-b-0">
    <label htmlFor={id} className="text-ui">
      {label}
    </label>
    <div className="flex items-center gap-2">{children}</div>
    <p className="text-caption wrap-anywhere text-muted-foreground">{detail}</p>
  </div>
)

export function Ai() {
  const control = useControl()
  const queries = useQueryClient()
  const ai = useApp((state) => state.settings.ai)
  const [address, setAddress] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)
  const [key, setKey] = useState("")
  const keyField = useRef<HTMLInputElement>(null)
  const addressField = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Whoever goes through the pages by keyboard stays among them.
    if (!ai.baseUrl && !document.activeElement?.closest("nav")) addressField.current?.focus()
  }, [])
  const saved = useQuery({
    queryKey: ["ai-key", ai.baseUrl],
    enabled: ai.baseUrl !== "",
    queryFn: async () => {
      const has = await control.hasAiKey()
      if (!has.ok) throw new Error(has.error.message)
      return has.value
    },
  })
  const typed = address === null ? ai.baseUrl : wholeAddress(address)
  const valid = typed === "" || /^https?:\/\/[^\s/@]+(\/\S*)?$/.test(typed)
  const saveAddress = () => {
    setRefused(!valid)
    if (!valid) return
    setAddress(null)
    if (typed !== ai.baseUrl) void control.changeSettings({ ai: { ...ai, baseUrl: typed } }).then((result) => control.report(result))
  }
  useLeaving(saveAddress)
  const saveKey = async (next: string) => {
    const result = await control.saveAiKey(next)
    control.report(result)
    if (!result.ok) return
    setKey("")
    // The button that was pressed can't be used any more. Whoever moved on meanwhile stays there.
    const { activeElement } = document
    if (activeElement === document.body || keyField.current?.parentElement?.contains(activeElement)) keyField.current?.focus()
    void queries.invalidateQueries({ queryKey: ["ai-key"] })
    void queries.invalidateQueries({ queryKey: ["models"] })
  }
  const removeKey = async () => {
    const question = { title: "Remove the key for this server?", detail: "It’s deleted from the system keyring and can’t be brought back. The AI sidebar may stop working without it.", confirm: "Remove key", safe: true }
    if (await control.ask(question)) await saveKey("")
  }
  const keyDetail = !ai.baseUrl
    ? "Set the server address first."
    : saved.error
      ? saved.error.message
      : saved.data
        ? "A key for this server is in the system keyring. It’s never shown again."
        : "Kept in the system keyring, for this server only. Leave it empty if the server needs none."
  return (
    <>
      <FieldRow
        id="ai-address"
        label="Server address"
        detail={!refused ? "Any server with an OpenAI-compatible API, usually ending in /v1" : "Write it like https://api.example.com/v1, without a name or a key in it."}
      >
        <Input
          ref={addressField}
          id="ai-address"
          placeholder="http://127.0.0.1:11434/v1"
          value={address ?? ai.baseUrl}
          aria-invalid={refused}
          data-unsaved={address === null || address === ai.baseUrl ? undefined : ""}
          onChange={(event) => {
            setAddress(event.target.value)
            setRefused(false)
          }}
          onBlur={saveAddress}
          onKeyDown={(event) => {
            if (event.key === "Enter") saveAddress()
            if (event.key !== "Escape") return
            setAddress(null)
            setRefused(false)
          }}
          className="font-mono text-meta"
        />
      </FieldRow>
      <FieldRow id="ai-key" label="Key" detail={keyDetail}>
        <Input
          ref={keyField}
          id="ai-key"
          type="password"
          placeholder={saved.data ? "Saved" : ""}
          value={key}
          disabled={!ai.baseUrl}
          data-unsaved={key === "" ? undefined : ""}
          onChange={(event) => setKey(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && key.trim()) void saveKey(key)
            if (event.key === "Escape") setKey("")
          }}
        />
        <Button variant="outline" disabled={!key.trim() || !ai.baseUrl} onClick={() => void saveKey(key)}>
          Save key
        </Button>
        {saved.data && (
          <Button variant="outline" onClick={() => void removeKey()}>
            Remove
          </Button>
        )}
      </FieldRow>
      <p className="py-4 text-caption text-muted-foreground">You choose the model and its effort in the AI sidebar. Nothing is sent to the server before you use it.</p>
    </>
  )
}
