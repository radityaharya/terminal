/** The height of Appearance's preview that lines may fill. */
const ROOM = 80
const MOST = 4

/** How the terminal's rows come out, and how many whole ones the preview has room for. */
export function previewRows(size: number, padding: number): { height: number; count: number } {
  const height = Math.round(size * 1.32) + padding
  return { height, count: Math.max(1, Math.min(MOST, Math.floor(ROOM / height))) }
}

const CONTRASTS = [
  { value: 1, label: "Off" },
  { value: 3, label: "Low" },
  { value: 4.5, label: "Medium" },
  { value: 7, label: "High" },
  { value: 21, label: "Highest" },
]

/** The steps to choose from. A number saved earlier that is none of them stays, in its place. */
export const contrastSteps = (saved: number) =>
  CONTRASTS.some(({ value }) => value === saved) ? CONTRASTS : [...CONTRASTS, { value: saved, label: `Custom (${saved})` }].sort((a, b) => a.value - b.value)
