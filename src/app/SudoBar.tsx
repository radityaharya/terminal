import { Dialog } from "@base-ui/react/dialog"
import { KeyRound, Pencil } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { backdropClass, DialogBody, DialogFooter, dialogClass, dialogTitleClass } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import type { SudoPrompt } from "@/ipc/bindings"
import { useControl } from "./context"
import { FooterButton } from "./FooterButton"
import { keepFocus } from "./tabs"

/** What sudo's prompt in a pane can be answered with. */
export function SudoBar({ pane, sudo }: { pane: string; sudo: SudoPrompt }) {
  const control = useControl()
  const [open, setOpen] = useState(false)
  const back = () => control.focusPane(pane)
  const change = () => {
    back()
    setOpen(true)
  }
  return (
    <>
      <div
        role="status"
        onMouseDown={keepFocus}
        className="absolute right-4 bottom-3 flex max-w-[calc(100%-32px)] flex-wrap items-center justify-end gap-1 rounded-md border bg-card p-1 shadow-float @max-[12rem]:right-1 @max-[12rem]:bottom-1 @max-[12rem]:max-h-[calc(100%-8px)] @max-[12rem]:max-w-[calc(100%-8px)] @max-[12rem]:overflow-y-auto @max-[12rem]:border-0 @max-[12rem]:p-0"
      >
        {sudo.refused && <span className="px-2 text-caption wrap-anywhere @max-[12rem]:px-1 @max-[12rem]:pt-1">The saved password is wrong</span>}
        <div className="sticky bottom-0 ml-auto flex max-w-full flex-wrap justify-end gap-1 bg-card">
          {sudo.saved && !sudo.refused && (
            <FooterButton label="Fill in password" keys="Enter" icon={KeyRound} onClick={() => void control.useSavedPassword(pane).then((result) => (control.report(result), back()))}>
              <Kbd keys="Enter" className="text-current [&_kbd]:border-transparent [&_kbd]:bg-transparent [&_kbd]:px-0 @max-xs:hidden" />
            </FooterButton>
          )}
          {sudo.saved ? (
            <FooterButton variant="ghost" label="Change" title="Change the saved password" icon={Pencil} onClick={change} />
          ) : (
            <FooterButton variant="ghost" label="Save password" icon={KeyRound} onClick={change} />
          )}
        </div>
      </div>
      {open && <PasswordDialog pane={pane} sudo={sudo} onClose={() => setOpen(false)} />}
    </>
  )
}

function PasswordDialog({ pane, sudo, onClose }: { pane: string; sudo: SudoPrompt; onClose(): void }) {
  const control = useControl()
  const field = useId()
  const [password, setPassword] = useState("")
  const [problem, setProblem] = useState("")
  const [saving, setSaving] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const save = async (next: string) => {
    setSaving(true)
    const result = await control.saveSudoPassword(pane, sudo.number, next)
    setSaving(false)
    if (result.ok) return onClose()
    // What was typed stays for another try, unless sudo has stopped asking.
    if (form.current && result.error.code === "failed") {
      form.current.querySelector("input")?.focus()
      return setProblem(result.error.message)
    }
    control.notify(result.error.message, "error")
    onClose()
  }
  // Also when the dialog goes because sudo stopped asking. Another tab may be in front by then.
  useEffect(
    () => () => {
      if (control.focusedPane() === pane) control.focusPane(pane)
    },
    [control, pane],
  )
  const whose = sudo.user ? `for ${sudo.user} ` : ""
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdropClass} />
        <Dialog.Popup finalFocus={false} className={dialogClass("w-96")}>
          <form
            ref={form}
            onSubmit={(event) => {
              event.preventDefault()
              if (password && !saving) void save(password)
            }}
            className="flex min-h-0 flex-col"
          >
            <DialogBody>
              <Dialog.Title className={dialogTitleClass}>sudo password</Dialog.Title>
              <label htmlFor={field} className="mt-4 mb-1 block text-label wrap-anywhere">
                Password {whose}on {sudo.server ?? "this computer"}
              </label>
              <Input id={field} type="password" autoFocus autoComplete="off" aria-invalid={problem !== ""} value={password} onChange={(event) => (setPassword(event.target.value), setProblem(""))} />
              {problem && (
                <p role="alert" className="mt-2 text-caption wrap-anywhere text-destructive-text">
                  {problem}
                </p>
              )}
              <Dialog.Description className="mt-2 text-caption text-muted-foreground">
                Kept in this computer’s keyring and never synced. When sudo asks again, press Enter to fill it in.
              </Dialog.Description>
            </DialogBody>
            <DialogFooter>
              {sudo.saved && (
                <Button variant="ghost" className="mr-auto" disabled={saving} onClick={() => void save("")}>
                  Remove
                </Button>
              )}
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!password || saving}>
                Save and fill in
              </Button>
            </DialogFooter>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
