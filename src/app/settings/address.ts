const HERE = /^(localhost|127(\.\d+){3}|\[::1\])(:\d+)?(\/\S*)?$/i
const HOST = /^[^\s/@:.]+(\.[^\s/@:.]+)+(:\d+)?(\/\S*)?$/

/** An address may be typed without its start. Only this computer is ever reached unencrypted that way. */
export function wholeAddress(text: string): string {
  const typed = text.trim()
  if (HERE.test(typed)) return `http://${typed}`
  return HOST.test(typed) ? `https://${typed}` : typed
}
