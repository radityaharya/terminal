/** Puts the fonts, character maps and decoders of PDF.js beside the app, which reads them when a PDF asks. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { Plugin } from "vite"

const FROM = "node_modules/pdfjs-dist"
export const PDF_DATA = ["cmaps", "standard_fonts", "wasm", "iccs"].map((folder) => `${FROM}/${folder}`)

export function pdfData(): Plugin {
  let root = ""
  return {
    name: "pdfjs-data",
    configResolved: (config) => void (root = config.root),
    configureServer(server) {
      server.middlewares.use("/pdfjs", (request, response, next) => {
        const file = join(root, FROM, decodeURIComponent((request.url ?? "").split("?")[0]))
        if (!PDF_DATA.some((folder) => file.startsWith(join(root, folder, "/"))) || !existsSync(file) || !statSync(file).isFile()) return next()
        if (file.endsWith(".wasm")) response.setHeader("content-type", "application/wasm")
        if (file.endsWith(".js")) response.setHeader("content-type", "text/javascript")
        response.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const folder of PDF_DATA)
        // Not the engine for the scripts in a PDF, which are never run.
        for (const name of readdirSync(join(root, folder)).filter((name) => !name.startsWith("quickjs")))
          this.emitFile({ type: "asset", fileName: `pdfjs/${folder.slice(FROM.length + 1)}/${name}`, source: readFileSync(join(root, folder, name)) })
    },
  }
}
