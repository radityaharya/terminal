import { LanguageDescription } from "@codemirror/language"
import { languages } from "@codemirror/language-data"

/** What the editor's own list doesn't have. */
const ALL: LanguageDescription[] = [
  ...languages.filter(({ name }) => name !== "Markdown"),
  // The editor's own has no colours for the code inside.
  LanguageDescription.of({
    name: "Markdown",
    extensions: ["md", "markdown", "mdown", "mkd"],
    load: () => import("@codemirror/lang-markdown").then(({ markdown, markdownLanguage }) => markdown({ base: markdownLanguage, codeLanguages: ALL })),
  }),
  LanguageDescription.of({ name: "HCL", alias: ["terraform", "tf"], extensions: ["tf", "tfvars", "hcl"], load: () => import("codemirror-lang-hcl").then(({ hcl }) => hcl()) }),
  LanguageDescription.of({ name: "Nix", extensions: ["nix"], load: () => import("@replit/codemirror-lang-nix").then(({ nix }) => nix()) }),
  LanguageDescription.of({ name: "GraphQL", alias: ["gql"], extensions: ["graphql", "gql"], load: () => import("cm6-graphql").then(({ graphqlLanguageSupport }) => graphqlLanguageSupport()) }),
  LanguageDescription.of({ name: "Svelte", extensions: ["svelte"], load: () => import("@replit/codemirror-lang-svelte").then(({ svelte }) => svelte()) }),
]

/** For the name after the opening of a block of code. */
export const languageNamed = (name: string) => LanguageDescription.matchLanguageName(ALL, name, false)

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
  const known = LanguageDescription.matchFilename(ALL, name)
  if (known) return known
  // `#!/bin/sh`, `#!/usr/bin/env -S node --flag`
  const words = firstLine.startsWith("#!") ? firstLine.slice(2).trim().split(/\s+/).map((word) => word.slice(word.lastIndexOf("/") + 1)) : []
  const program = words[0] === "env" ? words.slice(1).find((word) => !word.startsWith("-") && !word.includes("=")) : words[0]
  const wanted = NAMES.find(([names]) => names.test(name))?.[1] ?? PROGRAMS.find(([programs]) => programs.test(program ?? ""))?.[1]
  return (wanted && LanguageDescription.matchLanguageName(ALL, wanted, false)) || null
}
