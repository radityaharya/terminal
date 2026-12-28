/** The height of Appearance's preview that lines may fill. */
const ROOM = 80
const MOST = 4

/** How the terminal's rows come out, and how many whole ones the preview has room for. */
export function previewRows(size: number, padding: number): { height: number; count: number } {
  const height = Math.round(size * 1.32) + padding
  return { height, count: Math.max(1, Math.min(MOST, Math.floor(ROOM / height))) }
}
