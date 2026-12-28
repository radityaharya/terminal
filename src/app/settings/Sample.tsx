import type { ReactNode, Ref } from "react"
import { paletteOf, settingsInUse, themeOf } from "@/control/store"
import type { Palette } from "@/ipc/bindings"
import { mix } from "@/theme/theme"
import { ensureContrast } from "../../../vendor/ghostty-web/lib/renderer/contrast"
import { useApp } from "../context"
import { previewRows } from "./look"

export const fontOf = (family: string) => `"${family.replaceAll('"', "")}", "JetBrains Mono", monospace`

/** A few lines as programs print them. */
function linesOf({ colors, cursor, cursorText, selection }: Palette["terminal"], shown = (color: string) => color): ReactNode[] {
  const [, red, green, yellow, blue, magenta, cyan] = colors.map(shown)
  const prompt = (
    <>
      <span style={{ color: blue }}>~/projects</span> %{" "}
    </>
  )
  return [
    <>{prompt}git status</>,
    <>
      On branch <span style={{ color: cyan }}>main</span>, <span style={{ background: selection }}>selected text</span>
    </>,
    <>
      <span style={{ color: green }}>+ added</span> <span style={{ color: red }}>- removed</span> <span style={{ color: yellow }}>warning</span> <span style={{ color: magenta }}>const</span>
    </>,
    <>
      {prompt}
      <span style={{ background: cursor, color: cursorText }}>l</span>s
    </>,
  ]
}

/** In the draft's colours and font. */
export function Sample({ palette: { terminal }, ref }: { palette: Palette; ref?: Ref<HTMLDivElement> }) {
  const family = useApp((state) => settingsInUse(state).fontFamily)
  const size = useApp((state) => settingsInUse(state).fontSize)
  const weight = useApp((state) => settingsInUse(state).fontWeight)
  return (
    <div
      ref={ref}
      data-sample
      aria-hidden
      style={{ background: terminal.background, color: terminal.foreground, fontFamily: fontOf(family), fontSize: size, lineHeight: `${size + 5}px`, fontWeight: weight }}
      className="mb-2 overflow-hidden rounded-lg border p-3 whitespace-pre"
    >
      {linesOf(terminal).map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  )
}

const numberOf = (color: string) => Number.parseInt(color.slice(1), 16)

/** What Appearance changes, seen at once. Always as tall, so the field in use stays where it is. */
export function Preview() {
  const settings = useApp((state) => state.settings)
  const { font } = useApp(themeOf)
  const { terminal } = useApp(paletteOf)
  const size = font?.size ?? settings.fontSize
  const { height, count } = previewRows(size, settings.linePadding)
  // As the terminal does it.
  const shown = (color: string) =>
    settings.minimumContrast > 1 ? `#${ensureContrast(numberOf(color), numberOf(terminal.background), settings.minimumContrast).toString(16).padStart(6, "0")}` : color
  const lines = [
    // The first line has everything in it, for sizes that leave room for no other.
    <>
      Regular <span style={{ fontWeight: font?.weightBold ?? settings.fontWeightBold }}>Bold</span> =&gt; != <span style={{ color: shown(mix(terminal.background, terminal.foreground, 0.2)) }}>Faint</span>
    </>,
    ...linesOf(terminal, shown),
  ].slice(0, count)
  return (
    <div data-pinned aria-hidden className="sticky -top-3 z-10 border-b bg-background py-2">
      <div
        data-sample
        style={{
          background: terminal.background,
          color: shown(terminal.foreground),
          fontFamily: fontOf(font?.family ?? settings.fontFamily),
          fontSize: size,
          lineHeight: `${height}px`,
          fontWeight: font?.weight ?? settings.fontWeight,
          fontVariantLigatures: settings.ligatures ? "normal" : "none",
        }}
        className="flex h-24 flex-col justify-center overflow-hidden rounded-lg border px-3 whitespace-pre"
      >
        {lines.map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
    </div>
  )
}
