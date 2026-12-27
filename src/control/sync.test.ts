import { expect, test } from "bun:test"
import { inWords, previewLines } from "./sync"

test("the preview says what comes, what goes and what is replaced", () => {
  expect(previewLines({ arriving: 2, leaving: 1, replaced: 1, same: 0, settings: 3 })).toEqual([
    "2 profiles will be added to this computer.",
    "1 profile from this computer will be added to the bucket.",
    "1 profile on this computer will be replaced by the bucket’s version.",
    "3 settings, themes and shortcuts will change to the bucket’s version.",
  ])
  expect(previewLines({ arriving: 0, leaving: 0, replaced: 0, same: 0, settings: 0 })).toEqual(["There are no profiles yet, here or in the bucket."])
})

test("trouble is put into words, with its own detail first", () => {
  expect(inWords({ code: "refused", detail: null })).toBe("Cloudflare refused the token. Enter a new one.")
  expect(inWords({ code: "failed", detail: "No keyring." })).toBe("No keyring.")
  expect(inWords("plain")).toBe("plain")
})
