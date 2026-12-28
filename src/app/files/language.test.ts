import { expect, test } from "bun:test"
import { languageFor } from "./language"

const named = (names: string[], firstLine = "") => names.map((name) => [name, languageFor(name, firstLine)?.name ?? null])
const all = (language: string | null, names: string[]) => names.map((name) => [name, language])

test("common names get their colours, also those the editor doesn't list", () => {
  for (const [language, names] of [
    ["TypeScript", ["app.ts"]],
    ["Markdown", ["README.md", "a.mdown"]],
    ["HCL", ["main.tf", "a.tfvars", "nomad.hcl"]],
    ["Nix", ["flake.nix"]],
    ["GraphQL", ["schema.graphql", "q.gql"]],
    ["Svelte", ["App.svelte"]],
    ["Python", ["main.py"]],
    ["Rust", ["lib.rs"]],
    ["YAML", ["compose.yml"]],
    ["Shell", ["a.zsh", "a.fish", ".env", ".env.local", "prod.env", ".bashrc", ".bash_profile", ".bash_aliases", ".profile", ".zshrc", ".zshenv", ".zprofile", "PKGBUILD"]],
    ["JavaScript", ["tsconfig.jsonc", "a.json5"]],
    ["Properties files", ["app.conf", "app.service", "a.timer", "a.socket", ".gitconfig", ".editorconfig", ".npmrc", "a.desktop"]],
    ["Nginx", ["nginx.conf"]],
    ["Dockerfile", ["Dockerfile", "Dockerfile.dev", "Containerfile"]],
    ["TOML", ["Cargo.lock", "poetry.lock", "uv.lock"]],
  ] as const)
    expect(named([...names])).toEqual(all(language, [...names]))
  expect(named(["notes", "Makefile"])).toEqual(all(null, ["notes", "Makefile"]))
})

test("a script without a known name is told by its first line", () => {
  for (const [line, language] of [
    ["#!/usr/bin/env python3", "Python"],
    ["#!/bin/bash", "Shell"],
    ["#! /bin/sh -e", "Shell"],
    ["#!/usr/bin/env -S node --no-warnings", "JavaScript"],
    ["#!/usr/bin/python3.14", "Python"],
    ["#!/opt/finish/run", null],
    ["echo #!/bin/sh", null],
  ] as const)
    expect([line, languageFor("deploy", line)?.name ?? null]).toEqual([line, language])
})
