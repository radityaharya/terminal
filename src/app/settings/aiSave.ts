import type { Result } from "@/control/result"

export type AiDraft = { address: string | null; key: string }

type Save = {
  address(url: string): Promise<Result>
  key(key: string): Promise<Result>
}

/** One press saves what was typed in either field. The address goes first, as the key is kept for its server. */
export async function saveAi(save: Save, saved: string, typed: string, key: string): Promise<{ address: boolean; key: boolean; failure?: Result }> {
  if (typed !== saved) {
    const result = await save.address(typed)
    if (!result.ok) return { address: false, key: false, failure: result }
  }
  if (!key.trim()) return { address: true, key: false }
  const result = await save.key(key)
  return result.ok ? { address: true, key: true } : { address: true, key: false, failure: result }
}
