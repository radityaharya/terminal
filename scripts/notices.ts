/** Writes the licence texts of what the build puts into the app, for the packages to carry. */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { Plugin } from "vite"

/** What gets in without being bundled as code: imported by the style sheet, or copied into the repository. */
const ALSO = ["node_modules/tailwindcss", "vendor/ghostty-web"]
const FONTS = "public/fonts"
const NOTICE = /^(licen[cs]e|copying|notice|third[-_ ]?party)/i

/** The folder of the package that a bundled module came from. */
const packageOf = (module: string) => /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(module)?.[1]

function section(folder: string): string {
  // A copy in the repository may have no package.json.
  const about = join(folder, "package.json")
  const { name, version, license, author } = existsSync(about) ? JSON.parse(readFileSync(about, "utf8")) : { name: folder.slice(folder.lastIndexOf("/") + 1) }
  const texts = readdirSync(folder)
    .filter((file) => NOTICE.test(file) && statSync(join(folder, file)).isFile())
    .sort()
    .map((file) => readFileSync(join(folder, file), "utf8").trim())
  const by = typeof author === "string" ? author : author?.name
  const stated = `Licence: ${license}${by ? `. Author: ${by}` : ""}`
  return [`${name} ${version ?? ""}`.trim(), ...(texts.length ? texts : [stated])].join("\n\n")
}

export function notices(to: string): Plugin {
  let root = ""
  const found = new Set<string>()
  return {
    name: "notices",
    apply: "build",
    configResolved: (config) => void (root = config.root),
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle))
        if (chunk.type === "chunk")
          for (const module of chunk.moduleIds) {
            const folder = packageOf(module)
            if (folder && existsSync(join(folder, "package.json"))) found.add(folder)
          }
    },
    closeBundle() {
      const packages = [...found, ...ALSO.map((folder) => join(root, folder))].map(section)
      const fonts = readdirSync(join(root, FONTS))
        .filter((file) => file.startsWith("OFL-"))
        .map((file) => `${file.slice(4, -4)} (font)\n\n${readFileSync(join(root, FONTS, file), "utf8").trim()}`)
      const all = [...new Set([...packages, ...fonts])].sort((a, b) => a.localeCompare(b))
      const target = join(root, to)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, `Terminal is under the MIT licence. It contains the following, under their own terms.\n\n${all.join(`\n\n${"-".repeat(72)}\n\n`)}\n`)
    },
  }
}
