import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, ChevronRight, Import, X } from "lucide-react"
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Choice } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { keysOf } from "@/control/actions"
import { shortcutOf } from "@/control/shortcuts"
import { type SettingsSection, settingsPage, themeOf, themesOf } from "@/control/store"
import { isComposing } from "../composing"
import { useApp, useControl } from "../context"
import { useBack } from "../phone/back"
import { importFromTabby } from "../profiles"
import { About } from "./About"
import { Ai } from "./Ai"
import { Profiles } from "./Profiles"
import { contrastSteps } from "./look"
import { readNumber, stepped, written } from "./number"
import { fontOf, Preview } from "./Sample"
import { Shortcuts } from "./Shortcuts"
import { Sync } from "./Sync"
import { Themes } from "./Themes"
import type { Settings } from "@/ipc/bindings"
import { cn } from "@/lib/utils"

const SECTIONS: Record<SettingsSection, string> = {
  appearance: "Appearance",
  themes: "Themes",
  terminal: "Terminal",
  profiles: "Profiles",
  shortcuts: "Shortcuts",
  ai: "AI",
  sync: "Sync",
  about: "About",
}

/** Where the page shown last was scrolled to, until the app closes. */
let place = { section: "", top: 0 }

export default function SettingsView({ section }: { section: SettingsSection }) {
  const control = useControl()
  const view = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const phone = useApp((state) => !state.localShells)
  const index = useApp((state) => settingsPage(state)?.index === true)
  // Back goes from a section to the list, and from the list to the terminal.
  useBack(phone, () => (index ? control.showTerminal() : control.openSettingsIndex()))
  useLayoutEffect(() => {
    if (place.section !== section) place = { section, top: 0 }
    else if (page.current) page.current.scrollTop = place.top
  }, [section])
  // The view itself takes the focus, so the first Tab shows where it is and a click shows no ring.
  useEffect(() => {
    if (!view.current?.contains(document.activeElement)) view.current?.focus()
  }, [])
  useEffect(() => {
    view.current?.querySelector("nav [aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [section])
  useEffect(() => {
    // On the window, because focus may be nowhere after a button went away.
    const onKeyDown = (event: KeyboardEvent) => {
      const open = document.querySelector("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]")
      const inTool = event.target instanceof Element && event.target.closest("[data-tool]")
      // The first Escape only takes back what is being typed there.
      const typing = event.target instanceof Element && event.target.matches("[data-unsaved]")
      const { recording, draft } = control.store.getState()
      if (event.defaultPrevented || isComposing(event) || open || inTool || recording) return
      const field = view.current?.querySelector<HTMLInputElement>("[data-find]")
      const keys = shortcutOf(event)
      if (field && keys && ["Ctrl+F", ...keysOf("find", control.store.getState().settings)].includes(keys)) {
        event.preventDefault()
        field.focus()
        field.select()
      }
      if (event.key !== "Escape" || typing) return
      // From a theme being edited it leads back to the list.
      if (section !== "themes" || !draft) return control.showTerminal()
      // The question about unsaved changes opens at once, and the same press would close it.
      event.stopPropagation()
      void control.discardDraft()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [control, section])
  const Content = { appearance: Appearance, themes: Themes, terminal: Terminal, profiles: Profiles, shortcuts: Shortcuts, ai: Ai, sync: Sync, about: About }[section]
  return (
    <div ref={view} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
      {phone && (
        <header className="flex h-14 shrink-0 items-center gap-1 border-b px-1">
          <Button variant="ghost" size="icon" aria-label="Back" onClick={() => (index ? control.showTerminal() : control.openSettingsIndex())}>
            <ArrowLeft className="size-5!" />
          </Button>
          <h1 className="text-sub">{index ? "Settings" : SECTIONS[section]}</h1>
        </header>
      )}
      {phone && index && (
        <nav aria-label="Settings" className="min-h-0 flex-1 overflow-y-auto p-2">
          {(Object.keys(SECTIONS) as SettingsSection[])
            .filter((id) => id !== "shortcuts")
            .map((id) => (
              <button key={id} type="button" onClick={() => control.openSettings(id)} className="flex h-14 w-full items-center justify-between rounded-xl px-4 text-left text-ui active:bg-hover">
                {SECTIONS[id]}
                <ChevronRight className="size-4 text-muted-foreground" />
              </button>
            ))}
        </nav>
      )}
      <header className={cn("shrink-0 pr-7 pl-5", phone && "hidden")}>
        <div className={cn(column, "flex h-bar items-center gap-2")}>
          {/* The buttons' text, not their edge, lines up with the rows below. */}
          <nav aria-label="Settings" className="-ml-4 flex min-w-0 flex-1 gap-1 overflow-x-auto p-1 max-[900px]:gap-0 [&::-webkit-scrollbar]:hidden">
            {(Object.keys(SECTIONS) as SettingsSection[]).map((id) => (
              <Button key={id} variant="ghost" size="row" aria-pressed={id === section} onClick={() => control.openSettings(id)}>
                {SECTIONS[id]}
              </Button>
            ))}
          </nav>
          <Button variant="ghost" size="icon" aria-label="Close settings" title="Close settings (Escape)" className="-mr-2" onClick={() => control.showTerminal()}>
            <X />
          </Button>
        </div>
      </header>
      {/* What has the focus scrolls to below the part that stays at the top. */}
      <div key={section} ref={page} onScroll={(event) => (place.top = event.currentTarget.scrollTop)} hidden={phone && index} className="soft-edges min-h-0 flex-1 overflow-y-scroll px-5 pt-3 pb-7 [--above:12px] [--below:28px] has-data-pinned:scroll-pt-28">
        <div className={cn(column, "flex flex-col")}>
          <Content />
        </div>
      </div>
    </div>
  )
}

const column = "mx-auto w-full max-w-3xl"

/** What a section offers above its list. */
export const Toolbar = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 pb-3">{children}</div>
)

export const GroupHeading = ({ children }: { children: ReactNode }) => (
  <h2 className="pt-5 pb-2 text-caption font-medium text-muted-foreground">{children}</h2>
)

export const rowClass = "flex min-h-13 items-center py-2"

export function Setting({ label, detail, children }: { label: string; detail?: string; children(id: string): ReactNode }) {
  const id = useId()
  return (
    <div className={cn(rowClass, "justify-between gap-5")}>
      <div className="min-w-0 flex-1 basis-40">
        <label htmlFor={id} className="text-ui">
          {label}
        </label>
        {detail && <p className="text-caption wrap-anywhere text-muted-foreground">{detail}</p>}
      </div>
      {children(id)}
    </div>
  )
}

/** The setting and a way to change it, which saves at once. */
function useSetting<K extends keyof Settings>(key: K) {
  const control = useControl()
  const value = useApp((state) => state.settings[key])
  const change = (next: Settings[K]) =>
    void control.changeSettings({ [key]: next } as Pick<Settings, K>).then((result) => control.report(result))
  return [value, change] as const
}

type KeysOf<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings]

export function Toggle({ setting, label, detail }: { setting: KeysOf<boolean>; label: string; detail?: string }) {
  const [value, change] = useSetting(setting)
  return (
    <Setting label={label} detail={detail}>
      {(id) => <Switch id={id} checked={value} onCheckedChange={change} />}
    </Setting>
  )
}

/** Runs when the page goes away. A field that is removed by a shortcut never loses the focus first. */
export function useLeaving(run: () => void) {
  const latest = useRef(run)
  useEffect(() => {
    latest.current = run
  })
  useEffect(() => () => latest.current(), [])
}

type NumberProps = { value: number; onChange(value: number): void; label: string; detail?: string; min: number; max: number; step?: number }

export function NumberRow({ value, onChange: change, label, detail, min, max, step = 1 }: NumberProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const whole = Number.isInteger(step)
  const number = draft === null ? value : readNumber(draft, max >= 1000)
  const valid = number !== null && number >= min && number <= max && (!whole || Number.isInteger(number))
  const [tried, setTried] = useState(false)
  const entered = useRef(false)
  /** A small number may only be the start of a longer one. */
  const refused = draft !== null && !valid && (tried || (number !== null && number > max))
  const commit = () => {
    if (valid && number !== value) change(number)
    setDraft(null)
  }
  const finish = () => {
    if (valid || draft?.trim() === "") commit()
    else setTried(true)
  }
  useLeaving(() => valid && commit())
  return (
    <Setting label={label} detail={!refused ? detail : `${whole ? "A whole number between" : "Between"} ${written(min)} and ${written(max)}`}>
      {(id) => (
        <Input
          id={id}
          role="spinbutton"
          inputMode={whole ? "numeric" : "decimal"}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={number ?? value}
          value={draft ?? written(value)}
          aria-invalid={refused}
          data-unsaved={draft === null ? undefined : ""}
          onChange={(event) => {
            setDraft(event.target.value)
            setTried(false)
          }}
          onBlur={finish}
          // As with Tab, a click into the field selects the number, so typing replaces it. Another click places the cursor.
          onPointerDown={(event) => {
            entered.current = document.activeElement !== event.currentTarget
          }}
          onClick={(event) => entered.current && event.currentTarget.select()}
          onKeyDown={(event) => {
            // A number that can't be used stays there with the reason, to be corrected.
            if (event.key === "Enter") finish()
            if (event.key === "Escape") setDraft(null)
            const way = { ArrowUp: 1, ArrowDown: -1 }[event.key]
            if (!way) return
            event.preventDefault()
            setDraft(written(stepped(number ?? value, way * step, min, max)))
          }}
          // On release, so a held key saves once.
          onKeyUp={(event) => ["ArrowUp", "ArrowDown"].includes(event.key) && valid && commit()}
          className="w-28 shrink-0 text-right tabular-nums text-meta"
        />
      )}
    </Setting>
  )
}

function NumberField({ setting, ...props }: Omit<NumberProps, "value" | "onChange"> & { setting: KeysOf<number> }) {
  const [value, change] = useSetting(setting)
  return <NumberRow {...props} value={value} onChange={change} />
}

type ChoiceProps<K extends keyof Settings> = {
  setting: K
  label: string
  detail?: string
  options: { value: Settings[K] & (string | number); label: string; font?: string }[]
  className?: string
  search?: string
}

function ChoiceSetting<K extends keyof Settings>({ setting, label, detail, options, className, search }: ChoiceProps<K>) {
  const [value, change] = useSetting(setting)
  return (
    <Setting label={label} detail={detail}>
      {(id) => <Choice id={id} value={value as Settings[K] & (string | number)} options={options} className={className} search={search} onChange={(next) => change(next as Settings[K])} />}
    </Setting>
  )
}

export const WEIGHTS = [
  { value: 300, label: "Light" },
  { value: 400, label: "Regular" },
  { value: 500, label: "Medium" },
  { value: 600, label: "Semibold" },
  { value: 700, label: "Bold" },
  { value: 800, label: "Extra bold" },
]

/** Comes with the app, so it is there on every computer. */
const BUNDLED_FONT = "JetBrains Mono"

const useInstalledFonts = () => useQuery({ queryKey: ["fonts"], queryFn: useControl().listFonts, staleTime: Number.POSITIVE_INFINITY }).data ?? []

export function useFontFamilies(current: string): string[] {
  const fonts = useInstalledFonts()
  return [...new Set([current, BUNDLED_FONT, ...fonts])].sort((a, b) => a.localeCompare(b))
}

/** What a phone has no use for: it has no tab strip, mouse or Tabby. */
function DesktopOnly({ children }: { children: ReactNode }) {
  return useApp((state) => state.localShells) && children
}

function Appearance() {
  const control = useControl()
  const themes = useApp(useShallow(themesOf))
  const chosen = useApp((state) => state.settings.theme)
  const theme = useApp(themeOf)
  const contrast = useApp((state) => state.settings.minimumContrast)
  const font = useApp((state) => state.settings.fontFamily)
  const families = useFontFamilies(font)
  const installed = useInstalledFonts()
  const absent = installed.length > 0 && ![BUNDLED_FONT, "monospace", ...installed].includes(font)
  return (
    <>
      <DesktopOnly>
        <ChoiceSetting
          setting="tabLayout"
          label="Tabs"
          options={[
            { value: "top", label: "Top" },
            { value: "left", label: "Left sidebar" },
          ]}
        />
      </DesktopOnly>
      <ChoiceSetting
        setting="appearance"
        label="Dark or light"
        options={[
          { value: "system", label: "Follow the system" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
      />
      <Setting label="Theme">
        {(id) => <Choice id={id} value={chosen} options={themes.map(({ id, name }) => ({ value: id, label: name }))} onChange={(next) => void control.chooseTheme(next).then((result) => control.report(result))} />}
      </Setting>
      <Preview />
      {theme.font ? (
        <Setting label="Font" detail={`${theme.font.family}, size ${theme.font.size}. It belongs to the theme “${theme.name}”.`}>
          {(id) => (
            <Button id={id} variant="outline" onClick={() => control.editTheme(theme.id)}>
              Edit theme
            </Button>
          )}
        </Setting>
      ) : (
        <>
          <ChoiceSetting setting="fontFamily" label="Font" detail={absent ? `Not among your monospace fonts. If it isn’t installed, ${BUNDLED_FONT} is used.` : undefined} className="w-72" search="Find a font" options={families.map((value) => ({ value, label: value, font: fontOf(value) }))} />
          <NumberField setting="fontSize" label="Font size" min={6} max={48} step={0.5} />
          <ChoiceSetting setting="fontWeight" label="Text weight" options={WEIGHTS} />
          <ChoiceSetting setting="fontWeightBold" label="Bold weight" options={WEIGHTS} />
        </>
      )}
      <NumberField setting="linePadding" label="Line spacing" detail="Extra pixels in each row" min={0} max={24} />
      <Toggle setting="ligatures" label="Ligatures" detail="Joins symbols such as => when the font can" />
      <ChoiceSetting setting="minimumContrast" label="Contrast of faint text" detail="Makes text stand out when its colour is too close to the background" options={contrastSteps(contrast)} />
    </>
  )
}

function Terminal() {
  return (
    <>
      <ChoiceSetting
        setting="cursorStyle"
        label="Cursor"
        options={[
          { value: "bar", label: "Bar" },
          { value: "block", label: "Block" },
          { value: "underline", label: "Underline" },
        ]}
      />
      <Toggle setting="cursorBlink" label="Blinking cursor" />
      <Toggle setting="copyOnSelect" label="Copy on select" />
      <DesktopOnly>
        <ChoiceSetting
          setting="rightClick"
          label="Right click"
          detail="In programs that use the mouse too. Hold Shift to give them the click."
          options={[
            { value: "paste", label: "Pastes" },
            { value: "menu", label: "Opens a menu" },
          ]}
        />
      </DesktopOnly>
      <NumberField setting="scrollbackLines" label="Scrollback lines" detail="Kept for each pane, up to 200,000" min={0} max={200000} step={1000} />
      <Toggle setting="restoreTabs" label="Restore tabs" detail="Opens your tabs and splits again at the next start" />
      <DesktopOnly>
        <TabbyImport />
      </DesktopOnly>
    </>
  )
}

function TabbyImport() {
  const control = useControl()
  const found = useApp((state) => state.tabbyFound)
  const [skipped, setSkipped] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  return (
    <>
      <div className={cn(rowClass, "justify-between gap-5")}>
        <div className="min-w-0">
          <p className="text-ui">Import from Tabby</p>
          <p className="text-caption text-muted-foreground">
            {found ? "Brings over profiles, shortcuts and terminal settings. Importing again updates them." : "Tabby’s config file wasn’t found."}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={!found || busy}
          focusableWhenDisabled={busy}
          onClick={async () => {
            setBusy(true)
            setSkipped(await importFromTabby(control))
            setBusy(false)
          }}
        >
          <Import /> Import
        </Button>
      </div>
      {skipped.length > 0 && (
        <div className="py-3 text-ui">
          <p>Not carried over</p>
          <ul className="mt-1 list-disc pl-4 text-caption wrap-anywhere text-muted-foreground select-text">
            {skipped.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
