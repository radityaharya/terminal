import { useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isComposing } from "../composing"
import { useApp, useControl } from "../context"
import { wholeAddress } from "./address"
import { type AiDraft, saveAi } from "./aiSave"

export const FieldRow = ({ id, label, detail, children }: { id: string; label: string; detail: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2 border-b py-4 last:border-b-0">
    <label htmlFor={id} className="text-ui">
      {label}
    </label>
    <div className="flex items-center gap-2">{children}</div>
    <p className="text-caption wrap-anywhere text-muted-foreground">{detail}</p>
  </div>
)

/** What is typed and not saved yet stays until the app closes. It is never written anywhere. */
let kept: AiDraft = { address: null, key: "" }

export function Ai() {
  const control = useControl()
  const queries = useQueryClient()
  const ai = useApp((state) => state.settings.ai)
  const [{ address, key }, setDraft] = useState(kept)
  const change = (next: Partial<AiDraft>) => {
    kept = { ...kept, ...next }
    setDraft(kept)
  }
  const [refused, setRefused] = useState(false)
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
  const changed = typed !== ai.baseUrl
  const unsaved = changed || key.trim() !== ""
  /** The field that was in use keeps the keyboard, also when the button that was pressed can't be used any more. */
  const refresh = () => {
    const { activeElement } = document
    if (activeElement === document.body) keyField.current?.focus()
    void queries.invalidateQueries({ queryKey: ["ai-key"] })
    void queries.invalidateQueries({ queryKey: ["models"] })
  }
  const save = async () => {
    if (!unsaved) return
    const refuse = !valid || typed === ""
    setRefused(refuse)
    if (refuse) return addressField.current?.focus()
    const done = await saveAi(
      { address: (baseUrl) => control.changeSettings({ ai: { ...ai, baseUrl } }), key: (next) => control.saveAiKey(next) },
      ai.baseUrl,
      typed,
      key,
    )
    if (done.failure) control.report(done.failure)
    // What was typed meanwhile stays.
    if (done.address && kept.address === address) change({ address: null })
    if (done.key && kept.key === key) change({ key: "" })
    if (done.address) refresh()
  }
  const removeKey = async () => {
    const question = { title: "Remove the key for this server?", detail: "It’s deleted from the system keyring and can’t be brought back. The AI sidebar may stop working without it.", confirm: "Remove key" }
    if (!(await control.ask(question))) return
    const result = await control.saveAiKey("")
    control.report(result)
    if (result.ok) refresh()
  }
  const keyDetail = changed
    ? "Saved together with the address."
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
        detail={!refused ? "Any server with an OpenAI-compatible API, usually ending in /v1" : typed === "" ? "Set the server address first." : "Write it like https://api.example.com/v1, without a name or a key in it."}
      >
        <Input
          ref={addressField}
          id="ai-address"
          placeholder="http://127.0.0.1:11434/v1"
          value={address ?? ai.baseUrl}
          aria-invalid={refused}
          data-unsaved={address === null || address === ai.baseUrl ? undefined : ""}
          onChange={(event) => {
            change({ address: event.target.value })
            setRefused(false)
          }}
          onKeyDown={(event) => {
            if (isComposing(event.nativeEvent)) return
            if (event.key === "Enter") void save()
            if (event.key !== "Escape") return
            change({ address: null })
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
          placeholder={saved.data && !changed ? "Saved" : ""}
          value={key}
          data-unsaved={key === "" ? undefined : ""}
          onChange={(event) => change({ key: event.target.value })}
          onKeyDown={(event) => {
            if (isComposing(event.nativeEvent)) return
            if (event.key === "Enter") void save()
            if (event.key === "Escape") change({ key: "" })
          }}
        />
        {saved.data && !changed && (
          <Button variant="outline" onClick={() => void removeKey()}>
            Remove
          </Button>
        )}
      </FieldRow>
      <div className="flex items-center gap-3 border-b py-4">
        <Button variant="outline" disabled={!unsaved} onClick={() => void save()}>
          Save
        </Button>
        {unsaved && <span className="text-caption text-muted-foreground">Not saved yet.</span>}
      </div>
      <p className="py-4 text-caption text-muted-foreground">You choose the model and its effort in the AI sidebar. Nothing is sent to the server before you use it.</p>
    </>
  )
}
