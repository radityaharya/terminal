export const written = (value: number) => value.toLocaleString("en")

/** Reads a typed number, or null. In thousands, points and commas only group digits; elsewhere either one starts the decimals. */
export function readNumber(text: string, thousands: boolean): number | null {
  const typed = text.normalize("NFKC").trim()
  const plain = thousands ? typed.replace(/[.,\s]/g, "") : typed.replace(",", ".")
  return /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null
}

export const stepped = (value: number, step: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round((value + step) * 100) / 100))
