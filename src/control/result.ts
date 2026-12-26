export type ErrorCode = "notFound" | "notRunning" | "invalid" | "refused" | "changed" | "failed"
export type ControlError = { code: ErrorCode; message: string }
export type Result<T = void> = { ok: true; value: T } | { ok: false; error: ControlError }

export function done(): Result
export function done<T>(value: T): Result<T>
export function done(value?: unknown): Result<unknown> {
  return { ok: true, value }
}

export const failed = (code: ErrorCode, message: string): { ok: false; error: ControlError } => ({
  ok: false,
  error: { code, message },
})

/** Rust sends plain text, or an object with a message. */
export const messageOf = (error: unknown) =>
  typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error)
