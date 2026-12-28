/** What differs from one coding agent to the next. The protocol itself is in `acp/`. */
export type AgentKind = {
  /** The name Rust knows it by. */
  id: string
  name: string
  /** The oldest version this was made for. */
  oldest: [major: number, minor: number]
  update: string
  install: string
  /** Added to the program to log in from a terminal. We never see what is typed there. */
  login: string[]
  /** Under a request that offers to remember the answer. */
  always: string
  /** What it calls a conversation in which nothing was said. */
  untitled: RegExp
  /** Whether this model is one the agent hosts itself, which needs no login. */
  hosted(model: string, all: string[]): boolean
}

export const OPENCODE: AgentKind = {
  id: "opencode",
  name: "OpenCode",
  oldest: [2, 6],
  update: "opencode upgrade",
  install: "https://opencode.ai/docs",
  login: ["acp", "--login"],
  always: "“Always” is saved by OpenCode for this project, also outside this app.",
  untitled: /^New session - \d{4}-/,
  // Without a login or a provider of one's own, only its hosted ones are offered.
  hosted: (model, all) => model.startsWith("opencode/") && all.every((other) => other.startsWith("opencode/")),
}

export function isTooOld(version: string, [major, minor]: AgentKind["oldest"]): boolean {
  const [a = 0, b = 0] = version.split(".").map(Number)
  return Number.isFinite(a) && (a < major || (a === major && b < minor))
}
