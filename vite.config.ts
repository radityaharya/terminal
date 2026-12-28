import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { notices } from "./scripts/notices"
import { pdfData } from "./scripts/pdfjs"

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfData(), notices("src-tauri/gen/THIRD_PARTY_NOTICES")],
  clearScreen: false,
  resolve: {
    alias: {
      "@": local("./src"),
      "ghostty-web": local("./vendor/ghostty-web/lib/index.ts"),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/dist/**"] },
  },
  build: { target: "safari18", reportCompressedSize: false },
})
