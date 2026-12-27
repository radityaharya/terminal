type Part = { data: Uint8Array[]; onlyReplies: boolean; open: boolean }

const part = (open: boolean): Part => ({ data: [], onlyReplies: true, open })

function joined(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const piece of parts) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}

/**
 * What goes to the program, in the order it was typed. One write at a time; keys typed meanwhile
 * go together. A paste holds its place while the clipboard is read, and what is typed after it waits.
 */
export class InputQueue {
  private parts: Part[] = [part(false)]
  private filling: Part | null = null
  private sending = false
  private waiting: (() => void)[] = []

  constructor(private readonly write: (data: Uint8Array, reply: boolean) => Promise<void>) {}

  /** A `reply` is the terminal's own answer to the program, which doesn't wait for a paste. */
  add(data: Uint8Array, reply = false) {
    let to = this.filling ?? this.parts[this.parts.length - 1]
    if (reply && !this.filling) {
      if (this.parts[0].open) this.parts.unshift(part(false))
      to = this.parts[0]
    }
    to.data.push(data)
    to.onlyReplies &&= reply
    this.flush()
  }

  /** Keeps a place until `text` is there. `put` then adds it, and whatever it adds goes to that place. */
  async hold(text: string | Promise<string>, put: (text: string) => void): Promise<void> {
    const place = part(true)
    this.parts.push(place, part(false))
    try {
      const ready = await text
      // The program it was meant for may have ended meanwhile.
      if (!this.parts.includes(place)) return
      this.filling = place
      put(ready)
    } finally {
      this.filling = null
      place.open = false
      this.flush()
    }
  }

  /** Forgets everything not sent yet, pastes on their way included. */
  clear() {
    this.parts = [part(false)]
    this.settle()
  }

  /** Resolves once everything typed so far has been sent. */
  async empty(): Promise<void> {
    while (this.busy()) await new Promise<void>((resolve) => this.waiting.push(resolve))
  }

  private busy() {
    return this.sending || this.parts.some(({ data, open }) => open || data.length > 0)
  }

  private settle() {
    if (this.busy()) return
    for (const resolve of this.waiting.splice(0)) resolve()
  }

  private async flush() {
    if (this.sending) return
    this.sending = true
    for (;;) {
      while (this.parts.length > 1 && !this.parts[0].open && this.parts[0].data.length === 0) this.parts.shift()
      const [next] = this.parts
      if (next.open || next.data.length === 0) break
      const { data, onlyReplies } = next
      next.data = []
      next.onlyReplies = true
      // A failed write means the program just ended, which arrives as its own event.
      await this.write(joined(data), onlyReplies).catch(() => {})
    }
    this.sending = false
    this.settle()
  }
}
