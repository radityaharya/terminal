/** Writes the licence texts of what the build puts into the app, for the packages to carry and the app to show. */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { Plugin } from "vite"
import { PDF_DATA } from "./pdfjs"

/** What gets in without being bundled as code of the page: imported by the style sheet or a worker, or copied into the repository. */
const ALSO = ["node_modules/tailwindcss", "node_modules/pele", "vendor/ghostty-web", ...PDF_DATA]
const FONTS = "public/fonts"
const NOTICE = /^(licen[cs]e|copying|copyright|notice|unlicense|third[-_ ]?party)/i

const CORE_JS = `Copyright (c) 2013-2025 Denis Pushkarev (zloirock.ru), 2025-2026 CoreJS Company (core-js.io)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

/** The folder of the package that a bundled module came from. */
const packageOf = (module: string) => /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(module)?.[1]

/** Something that ships, and the licence texts it came with. */
type Part = { name: string; text: string }

const textsIn = (folder: string) =>
  readdirSync(folder)
    .filter((file) => NOTICE.test(file) && statSync(join(folder, file)).isFile())
    .sort()
    .map((file) => readFileSync(join(folder, file), "utf8").trim())
    .join("\n\n")

function npmPart(folder: string): Part {
  // A copy in the repository may have no package.json.
  const about = join(folder, "package.json")
  const { name, version, license, author } = existsSync(about) ? JSON.parse(readFileSync(about, "utf8")) : { name: folder.slice(folder.lastIndexOf("/") + 1) }
  const by = typeof author === "string" ? author : author?.name
  return { name: `${name} ${version ?? ""}`.trim(), text: textsIn(folder) || `Licence: ${license}${by ? `. Author: ${by}` : ""}` }
}

type Crate = { id: string; name: string; version: string; license: string | null; repository: string | null; manifest_path: string; targets: { kind: string[] }[] }
type Metadata = { packages: Crate[]; resolve: { root: string; nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] } }

/** The crates that are linked into the app, so none that only takes part in building it. */
function crates(manifest: string): Part[] {
  const target = `${process.arch === "arm64" ? "aarch64" : "x86_64"}-unknown-linux-gnu`
  const said = execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", target], { cwd: manifest, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  const { packages, resolve }: Metadata = JSON.parse(said)
  const byId = new Map(packages.map((crate) => [crate.id, crate]))
  const needs = new Map(resolve.nodes.map((node) => [node.id, node.deps]))
  const linked = new Set<Crate>()
  const follow = (id: string) => {
    const crate = byId.get(id)!
    if (linked.has(crate) || crate.targets.some(({ kind }) => kind.includes("proc-macro"))) return
    linked.add(crate)
    for (const { pkg, dep_kinds } of needs.get(id) ?? []) if (dep_kinds.some(({ kind }) => kind === null)) follow(pkg)
  }
  follow(resolve.root)
  return [...linked]
    .filter((crate) => crate.id !== resolve.root)
    .map(({ name, version, license, repository, manifest_path }) => {
      const texts = textsIn(dirname(manifest_path))
      // The Mozilla licence asks to say where the source is.
      const source = license?.includes("MPL") || !texts ? repository : null
      return { name: `${name} ${version} (Rust)`, text: [!texts && `Licence: ${license}`, source && `Source: ${source}`, texts].filter(Boolean).join("\n\n") }
    })
}

/** Many of them carry the very same text, which is then printed once. */
function joined(parts: Part[]): string {
  const names = new Map<string, Set<string>>()
  for (const { name, text } of parts.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!names.has(text)) names.set(text, new Set())
    names.get(text)!.add(name)
  }
  return [...names].map(([text, under]) => `${[...under].join("\n")}\n\n${text}`).join(`\n\n${"-".repeat(72)}\n\n`)
}

export function notices(to: string): Plugin {
  let root = ""
  let page = ""
  const found = new Set<string>()
  return {
    name: "notices",
    apply: "build",
    configResolved: (config) => {
      root = config.root
      page = join(root, config.build.outDir)
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle))
        if (chunk.type === "chunk")
          for (const module of chunk.moduleIds) {
            const folder = packageOf(module)
            if (folder && existsSync(join(folder, "package.json"))) found.add(folder)
          }
    },
    closeBundle() {
      const packages = [...found, ...ALSO.map((folder) => join(root, folder))].map(npmPart)
      const fonts = readdirSync(join(root, FONTS))
        .filter((file) => file.startsWith("OFL-"))
        .map((file) => ({ name: `${file.slice(4, -4)} (font)`, text: readFileSync(join(root, FONTS, file), "utf8").trim() }))
      // PDF.js carries these inside its own files, without their text.
      const inside = { name: "core-js (inside PDF.js)", text: CORE_JS }
      const all = joined([...packages, inside, ...fonts, ...crates(join(root, "src-tauri"))])
      const target = join(root, to)
      mkdirSync(dirname(target), { recursive: true })
      const text = `Terminal is under the MIT licence. It contains the following, under their own terms.\n\n${all}\n`
      writeFileSync(target, text)
      writeFileSync(join(page, "notices.txt"), text)
    },
  }
}
