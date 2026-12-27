import type { Code, SyncPreview, Trouble } from "@/ipc/bindings"
import { messageOf } from "./result"

const WORDS: Record<Code, string> = {
  offline: "Not connected. Changes are kept and synced later.",
  refused: "Cloudflare refused the token. Enter a new one.",
  clock: "This computer’s clock is wrong. Set it right, then sync again.",
  no_bucket: "This bucket doesn’t exist. Check its name in Cloudflare.",
  bad_address: "This isn’t an R2 address. It looks like https://<account>.r2.cloudflarestorage.com/<bucket>.",
  bad_code: "This isn’t a setup code. Copy the whole text from the other device.",
  wrong_passphrase: "Wrong passphrase.",
  vault_changed: "Sync was started over on another device. Enter its passphrase to join again.",
  vault_gone: "The synced data was deleted. Nothing here was changed.",
  damaged: "The synced data can’t be read. Nothing was changed. You can start over with what is on this computer.",
  newer_version: "Another device uses a newer version. Update this app.",
  too_large: "There is too much to sync. The limit is 4 MB.",
  busy: "Another device is syncing. Trying again soon.",
  failed: "Something went wrong. Nothing was changed.",
}

const isTrouble = (error: unknown): error is Trouble => typeof error === "object" && error !== null && "code" in error && String(error.code) in WORDS

export const inWords = (error: unknown): string => (isTrouble(error) ? (error.detail ?? WORDS[error.code]) : messageOf(error))

const profiles = (amount: number) => `${amount} ${amount === 1 ? "profile" : "profiles"}`

/** What the first sync would do, a line for each thing that happens. */
export function previewLines({ arriving, leaving, replaced, same, settings }: SyncPreview): string[] {
  return [
    arriving > 0 && `${profiles(arriving)} will be added to this computer.`,
    leaving > 0 && `${profiles(leaving)} from this computer will be added to the bucket.`,
    replaced > 0 && `${profiles(replaced)} on this computer will be replaced by the bucket’s version.`,
    same > 0 && `${profiles(same)} ${same === 1 ? "is" : "are"} the same on both.`,
    settings > 0 && `${settings} ${settings === 1 ? "setting, theme or shortcut" : "settings, themes and shortcuts"} will change to the bucket’s version.`,
    arriving + leaving + replaced + same === 0 && "There are no profiles yet, here or in the bucket.",
  ].filter((line) => line !== false)
}
