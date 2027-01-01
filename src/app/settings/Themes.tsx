import { ArrowLeft, Check, Download, Import, Pencil, Plus, Trash2 } from "lucide-react"
import { type RefObject, useEffect, useMemo, useRef } from "react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { ColorField, Swatch } from "@/components/ui/color-field"
import { Input } from "@/components/ui/input"
import { Choice } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import type { Result } from "@/control/result"
import { type Draft, isDark, themesOf } from "@/control/store"
import type { Palette, Theme, ThemeFont } from "@/ipc/bindings"
import { ANSI_COLORS, DEFAULT_THEME, INTERFACE_GROUPS, isPlainFont, MAX_NAME, plainName, problemsOf, TERMINAL_COLORS } from "@/theme/theme"
import { cn } from "@/lib/utils"
import { isComposing } from "../composing"
import { useApp, useControl } from "../context"
import { fontOf, Sample } from "./Sample"
import { GroupHeading, NumberRow, Setting, Toolbar, useFontFamilies, WEIGHTS } from "./SettingsView"

export function Themes() {
  const draft = useApp((state) => state.draft)
  const edited = useRef<Draft>(null)
  useEffect(() => {
    if (draft) edited.current = draft
  }, [draft])
  const startedNew = useRef(false)
  return draft ? <Editor draft={draft} /> : <List edited={edited} startedNew={startedNew} />
}

const focusEdit = (row: Element | null | undefined) => row?.querySelector<HTMLElement>("[data-edit]")?.focus()

/** Both are for giving the focus back after the editor: what was open in it, and whether “New theme” opened it. */
function List({ edited, startedNew }: { edited: RefObject<Draft | null>; startedNew: RefObject<boolean> }) {
  const newButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const control = useControl()
  const all = useApp(useShallow(themesOf))
  const { themes, theme: used } = useApp((state) => state.settings)
  const dark = useApp(isDark)
  useEffect(() => {
    if (!edited.current) return
    const { theme, before } = edited.current
    const rowOf = (id: string) => list.current?.querySelector(`[data-row="${CSS.escape(id)}"]`)
    // A copy that wasn't kept leads back to what opened it, and a saved one with a new id is in use.
    if (startedNew.current && !rowOf(theme.id)) newButton.current?.focus()
    else focusEdit(rowOf(theme.id) ?? rowOf(before ? used : DEFAULT_THEME))
    edited.current = null
    startedNew.current = false
  }, [])
  const report = (result: Result<unknown>) => control.report(result)
  const remove = async (theme: Theme) => {
    const confirmed = await control.ask({
      title: `Delete \u2068${theme.name}\u2069?`,
      detail: theme.id === used ? "The default theme takes its place." : "The theme in use stays as it is.",
      confirm: "Delete theme",
    })
    if (!confirmed) return
    const at = all.findIndex((other) => other.id === theme.id)
    report(await control.deleteTheme(theme.id))
    const rows = list.current?.children
    if (rows && document.activeElement === document.body) focusEdit(rows[Math.min(at, rows.length - 1)])
  }
  return (
    <>
      <Toolbar>
        <p className="min-w-0 flex-1 basis-60 text-ui text-muted-foreground">Colours for the app and the terminal, in dark and light.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void control.importTheme().then(report)}>
            <Import /> Import theme
          </Button>
          <Button
            ref={newButton}
            variant="outline"
            title="Starts as a copy of the default theme"
            onClick={() => {
              startedNew.current = true
              control.editTheme(DEFAULT_THEME)
            }}
          >
            <Plus /> New theme
          </Button>
        </div>
      </Toolbar>
      <div ref={list} data-rows aria-label="Themes">
        {all.map((theme) => {
          const builtIn = !themes.some(({ id }) => id === theme.id)
          const { interface: colors, terminal } = dark ? theme.dark : theme.light
          const edit = builtIn ? `Edit a copy of ${theme.name}` : `Edit ${theme.name}`
          return (
            <div key={theme.id} data-row={theme.id} className="flex h-10 items-center gap-2">
              <span className="flex shrink-0 gap-1">
                {[colors.panel, colors.background, colors.brand, terminal.colors[1], terminal.colors[4]].map((color, index) => (
                  <Swatch key={index} color={color} />
                ))}
              </span>
              <span dir="auto" className="min-w-0 truncate text-ui" title={theme.name}>
                {theme.name}
              </span>
              <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">{builtIn && "Built in"}</span>
              {theme.id === used ? (
                <span className="flex shrink-0 items-center gap-2 px-3 text-label">
                  <Check className="size-3.5" /> In use
                </span>
              ) : (
                <Button variant="ghost" size="row" aria-label={`Use ${theme.name}`} onClick={(event) => {
                    // This button goes away.
                    focusEdit(event.currentTarget.closest("[data-row]"))
                    void control.chooseTheme(theme.id).then(report)
                  }}>
                  Use
                </Button>
              )}
              <Button data-edit variant="ghost" size="icon" aria-label={edit} title={edit} onClick={() => control.editTheme(theme.id)}>
                <Pencil />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Export ${theme.name}`} title="Export to a file" onClick={() => void control.exportTheme(theme.id).then(report)}>
                <Download />
              </Button>
              {builtIn ? (
                <span className="size-8 shrink-0" />
              ) : (
                <Button variant="ghost" size="icon" aria-label={`Delete ${theme.name}`} title="Delete" onClick={() => void remove(theme)}>
                  <Trash2 />
                </Button>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

const gridClass = "grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-x-7"

function Editor({ draft: { theme, dark, changed } }: { draft: Draft }) {
  const control = useControl()
  const mode = dark ? "dark" : "light"
  const palette = theme[mode]
  const top = useRef<HTMLDivElement>(null)
  const terminalSample = useRef<HTMLDivElement>(null)
  const paletteSample = useRef<HTMLDivElement>(null)
  const problems = useMemo(() => problemsOf(theme), [theme])
  const blocking = problems.find(({ blocks }) => blocks)
  const others = problems.filter((problem) => problem !== blocking)
  const reason = theme.name.trim() ? blocking && `Can’t save yet: ${blocking.text}` : "The theme needs a name."
  const change = (part: Partial<Palette>) => control.changeDraft({ [mode]: { ...palette, ...part } })
  const { terminal } = palette
  const save = () =>
    void control.saveDraft().then((result) => {
      if (!result.ok) control.notify(result.error.message, "error")
    })

  useEffect(() => {
    top.current?.parentElement?.parentElement?.scrollTo(0, 0)
    // The button that opened the editor is gone, so Tab goes on from here.
    if (document.activeElement === document.body) top.current?.focus({ preventScroll: true })
  }, [])

  return (
    <>
      {/* Past the padding above it, where rows would show while they scroll. */}
      <div ref={top} data-pinned tabIndex={-1} className="sticky -top-3 z-10 flex flex-wrap items-center gap-2 border-b bg-background py-2 outline-none">
        <Button variant="ghost" size="icon" aria-label="Back to all themes" title="Back, without saving" className="-ml-2" onClick={() => void control.discardDraft()}>
          <ArrowLeft />
        </Button>
        <Input
          aria-label="Theme name"
          dir="auto"
          value={theme.name}
          maxLength={MAX_NAME}
          aria-invalid={!theme.name.trim()}
          onChange={(event) => control.changeDraft({ name: plainName(event.target.value) })}
          onKeyDown={(event) => event.key === "Enter" && !isComposing(event.nativeEvent) && !reason && save()}
          className="flex-1 basis-40"
        />
        <div role="group" aria-label="Colours to edit" className="flex gap-1">
          {[true, false].map((which) => (
            <Button key={String(which)} variant="ghost" size="row" aria-pressed={which === dark} onClick={() => control.showDraft(which)}>
              {which ? "Dark" : "Light"}
            </Button>
          ))}
        </div>
        {/* Wide enough for both words, so the first edit moves nothing. */}
        <Button variant="outline" className="w-20 px-0" onClick={() => void control.discardDraft()}>
          {changed ? "Discard" : "Cancel"}
        </Button>
        <Button
          disabled={reason !== undefined}
          onClick={save}
        >
          Save
        </Button>
        {/* In the bar, so it is in view wherever the page is scrolled to. It lies over the space above the first colours, so it needs no room of its own and moves nothing. */}
        <p
          role="status"
          title={problems.map(({ text }) => text).join("\n") || undefined}
          className={cn("absolute inset-x-0 top-full mt-px truncate bg-background pt-1 text-caption empty:hidden", reason ? "text-destructive-text" : "text-muted-foreground")}
        >
          {reason ?? (others.length > 0 && `${others.length > 1 ? `1 of ${others.length}: ` : ""}${others[0].text}`)}
        </p>
      </div>
      {INTERFACE_GROUPS.map(({ name, colors }) => (
        <section key={name} aria-label={name}>
          <GroupHeading>{name}</GroupHeading>
          <div className={gridClass}>
            {colors.map(([key, label]) => (
              <ColorField key={key} label={label} value={palette.interface[key]} onChange={(color) => change({ interface: { ...palette.interface, [key]: color } })} />
            ))}
          </div>
        </section>
      ))}
      <section aria-label="Terminal">
        <GroupHeading>Terminal</GroupHeading>
        <Sample ref={terminalSample} palette={palette} />
        <div className={gridClass}>
          {TERMINAL_COLORS.map(([key, label]) => (
            <ColorField key={key} label={label} preview={terminalSample} value={terminal[key]} onChange={(color) => change({ terminal: { ...terminal, [key]: color } })} />
          ))}
        </div>
      </section>
      <section aria-label="Terminal palette">
        <GroupHeading>The 16 colours programs use</GroupHeading>
        <Sample ref={paletteSample} palette={palette} />
        <div className={gridClass}>
          {ANSI_COLORS.map((label, index) => (
            <ColorField
              key={label}
              label={label}
              preview={paletteSample}
              value={terminal.colors[index]}
              onChange={(color) => change({ terminal: { ...terminal, colors: terminal.colors.with(index, color) } })}
            />
          ))}
        </div>
      </section>
      <section aria-label="Terminal font">
        <GroupHeading>Terminal font</GroupHeading>
        <Font font={theme.font} />
      </section>
    </>
  )
}

function Font({ font }: { font: ThemeFont | null }) {
  const control = useControl()
  const settings = useApp((state) => state.settings)
  const families = useFontFamilies(font?.family ?? settings.fontFamily).filter(isPlainFont)
  const change = (part: Partial<ThemeFont>) => font && control.changeDraft({ font: { ...font, ...part } })
  const own = () => ({
    family: isPlainFont(settings.fontFamily) ? settings.fontFamily : "JetBrains Mono",
    size: settings.fontSize,
    weight: settings.fontWeight,
    weightBold: settings.fontWeightBold,
  })
  return (
    <>
      <Setting label="Its own font" detail="Off uses the font from Appearance">
        {(id) => <Switch id={id} checked={font !== null} onCheckedChange={(on) => control.changeDraft({ font: on ? own() : null })} />}
      </Setting>
      {font && (
        <>
          <Setting label="Font">
            {(id) => <Choice id={id} className="w-72" search="Find a font" value={font.family} options={families.map((value) => ({ value, label: value, font: fontOf(value) }))} onChange={(family) => change({ family })} />}
          </Setting>
          <NumberRow label="Font size" min={6} max={48} step={0.5} value={font.size} onChange={(size) => change({ size })} />
          <Setting label="Text weight">{(id) => <Choice id={id} value={font.weight} options={WEIGHTS} onChange={(weight) => change({ weight })} />}</Setting>
          <Setting label="Bold weight">{(id) => <Choice id={id} value={font.weightBold} options={WEIGHTS} onChange={(weightBold) => change({ weightBold })} />}</Setting>
        </>
      )}
    </>
  )
}
