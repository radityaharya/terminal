/** Hue in degrees; saturation and value from 0 to 1. */
export type Hsv = { h: number; s: number; v: number }

export function hsvOf(color: string): Hsv {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255)
  const v = Math.max(r, g, b)
  const range = v - Math.min(r, g, b)
  if (range === 0) return { h: 0, s: 0, v }
  const turn = v === r ? (g - b) / range : v === g ? 2 + (b - r) / range : 4 + (r - g) / range
  return { h: (turn * 60 + 360) % 360, s: range / v, v }
}

export function hexOf({ h, s, v }: Hsv): string {
  const channel = (shift: number) => {
    const at = (shift + h / 60) % 6
    return Math.round((v - v * s * Math.max(0, Math.min(at, 4 - at, 1))) * 255)
  }
  return `#${[channel(5), channel(3), channel(1)].map((value) => value.toString(16).padStart(2, "0")).join("")}`
}
