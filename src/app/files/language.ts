import { LanguageDescription } from "@codemirror/language"
import { languages } from "@codemirror/language-data"

/** Names the editor's own list leaves out, with the language there that fits. */
const NAMES: [RegExp, string][] = [
  [/\.(zsh|fish|env)$|^\.env\..+$|^\.(env|bashrc|bash_profile|bash_aliases|profile|zshrc|zshenv|zprofile)$|^PKGBUILD$/, "Shell"],
  // Its parser is the one that takes comments and loose commas in its stride.
  [/\.(jsonc|json5)$/, "JavaScript"],
  [/\.(conf|service|socket|timer|mount|automount|target|path|slice|scope|swap|desktop)$|^\.(gitconfig|editorconfig|npmrc)$/, "Properties files"],
  [/^Dockerfile\..+$|^Containerfile$/, "Dockerfile"],
  [/^(Cargo|poetry|uv)\.lock$/, "TOML"],
]

/** For a script whose name says nothing. */
const PROGRAMS: [RegExp, string][] = [
  [/^(ba|z|da|k|a|fi)?sh$/, "Shell"],
  [/^python[\d.]*$/, "Python"],
  [/^(node|bun)$/, "JavaScript"],
  [/^deno$/, "TypeScript"],
  [/^ruby$/, "Ruby"],
  [/^perl$/, "Perl"],
]

export function languageFor(name: string, firstLine: string): LanguageDescription | null {
  const known = LanguageDescription.matchFilename(languages, name)
  if (known) return known
  // `#!/bin/sh`, `#!/usr/bin/env -S node --flag`
  const words = firstLine.startsWith("#!") ? firstLine.slice(2).trim().split(/\s+/).map((word) => word.slice(word.lastIndexOf("/") + 1)) : []
  const program = words[0] === "env" ? words.slice(1).find((word) => !word.startsWith("-") && !word.includes("=")) : words[0]
  const wanted = NAMES.find(([names]) => names.test(name))?.[1] ?? PROGRAMS.find(([programs]) => programs.test(program ?? ""))?.[1]
  return (wanted && LanguageDescription.matchLanguageName(languages, wanted, false)) || null
}
