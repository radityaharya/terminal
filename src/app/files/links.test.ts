import { expect, test } from "bun:test"
import { headingId, mistakeIn, previewKind, targetOf } from "./links"

test("which files have a preview", () => {
  expect(["README.md", "a.MARKDOWN", "logo.svg", "a.md.txt", "a.png"].map(previewKind)).toEqual(["markdown", "markdown", "svg", null, null])
})

test("an address leads to the web, a heading, a file or nowhere", () => {
  const at = (address: string) => targetOf(address, "/home/u/forest/docs")
  expect(at("https://example.com/a")).toEqual({ type: "web", url: "https://example.com/a" })
  expect(at("//example.com/p.png")).toEqual({ type: "web", url: "https://example.com/p.png" })
  expect(at("#Set%20up")).toEqual({ type: "heading", id: "Set up" })
  expect(at("../src/my%20file.ts#L12")).toEqual({ type: "file", path: "/home/u/forest/src/my file.ts", line: 12 })
  expect(at("./a.md?raw=1#part")).toEqual({ type: "file", path: "/home/u/forest/docs/a.md", line: 1 })
  expect(at("/etc/hosts")).toEqual({ type: "file", path: "/etc/hosts", line: 1 })
  for (const address of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", ""]) expect(at(address)).toEqual({ type: "none" })
})

test("headings are named as links expect", () => {
  expect(headingId("Set up: the `app` (שלום)")).toBe("set-up-the-app-שלום")
})

test("a mistake in a diagram is told in one line", () => {
  expect(mistakeIn(2, "Parse error on line 2:\n  A --> \n-------^\nExpecting 'NODE_STRING', got 'EOF'")).toBe("This diagram has a mistake in line 2: Expecting 'NODE_STRING', got 'EOF'")
  expect(mistakeIn(0, "No diagram type detected for the given text.")).toBe("This diagram has a mistake: No diagram type detected for the given text.")
  expect(mistakeIn(3, "Parse error on line 3:\n  x")).toBe("This diagram has a mistake in line 3.")
})
