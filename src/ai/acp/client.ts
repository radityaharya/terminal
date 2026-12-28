/** JSON-RPC as the Agent Client Protocol speaks it: one message a line. Knows no agent. */

export class AcpError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data: unknown = null,
  ) {
    super(message)
  }
}

type Handlers = {
  /** What the agent asks of us. Undefined when we don't know the method. */
  request(method: string, params: unknown): Promise<unknown> | undefined
  notify(method: string, params: unknown): void
}

type Waiting = { resolve(result: unknown): void; reject(error: AcpError): void }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

export class Client {
  private next = 0
  private readonly waiting = new Map<number, Waiting>()
  private over: AcpError | null = null

  constructor(
    private readonly write: (line: string) => Promise<void>,
    private readonly handlers: Handlers,
  ) {}

  ask<T>(method: string, params: unknown): Promise<T> {
    if (this.over) return Promise.reject(this.over)
    const id = ++this.next
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as Waiting["resolve"], reject })
      this.send({ id, method, params })
    })
  }

  tell(method: string, params: unknown) {
    if (!this.over) this.send({ method, params })
  }

  receive(line: string) {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!isObject(message) || this.over) return
    const { id, method, params, result, error } = message
    if (typeof method === "string") {
      if (typeof id !== "number" && typeof id !== "string") return this.handlers.notify(method, params)
      const answer = this.handlers.request(method, params)
      if (!answer) return this.send({ id, error: { code: -32601, message: "Method not found" } })
      void answer.then(
        (result) => this.over || this.send({ id, result }),
        () => this.over || this.send({ id, error: { code: -32603, message: "Internal error" } }),
      )
      return
    }
    const waiting = typeof id === "number" ? this.waiting.get(id) : undefined
    if (!waiting) return
    this.waiting.delete(id as number)
    if (!isObject(error)) return waiting.resolve(result)
    waiting.reject(new AcpError(String(error.message ?? "The agent refused this."), Number(error.code) || 0, error.data))
  }

  /** The other side is gone. */
  end(reason: string) {
    this.over ??= new AcpError(reason, 0)
    for (const { reject } of this.waiting.values()) reject(this.over)
    this.waiting.clear()
  }

  private send(message: Record<string, unknown>) {
    this.write(JSON.stringify({ jsonrpc: "2.0", ...message })).catch(() => this.end("The agent can’t be reached."))
  }
}
