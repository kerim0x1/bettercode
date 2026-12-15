import type { Example } from "./demo"
import { changesFor, diffLines, type Patch } from "./patches"

export function agentRun(chat: Example) {
  const ticks = chat.seconds * 10
  const explore = Math.round((ticks * 4) / 15)
  const review = Math.round(ticks / 5)
  return [
    {
      name: "Explorer",
      task: "Map project files",
      tools: 4,
      tokens: 1200,
      start: 0,
      end: explore,
      view: "Files",
    },
    {
      name: "Developer",
      task: "Implement changes",
      tools: 7,
      tokens: 4800,
      start: explore,
      end: ticks - review,
      view: "Changes",
    },
    {
      name: "Reviewer",
      task: "Verify the build",
      tools: 2,
      tokens: 820,
      start: ticks - review,
      end: ticks,
      view: "Terminal",
    },
  ] as const
}

export function projectSteps(chat: Example) {
  return [
    {
      id: 1,
      label: "Inspect the project",
      detail: chat.read,
      tool: "files.read",
      view: "Files",
    },
    {
      id: 2,
      label: "Update " + chat.file,
      detail: "src/" + chat.file,
      tool: "files.edit",
      view: "Changes",
    },
    {
      id: 3,
      label: "Update " + chat.second,
      detail: "src/" + chat.second,
      tool: "files.edit",
      view: "Changes",
    },
    {
      id: 4,
      label: "Check the build",
      detail: "npm test -- " + chat.test,
      tool: "terminal.run",
      view: "Terminal",
    },
  ] as const
}

export type ProjectFile = {
  name: string
  path: string
  lines: string[]
  start: number
  patch?: Patch
}

export function projectFiles(chat: Example): ProjectFile[] {
  const source = changesFor(chat).map((patch) => ({
    name: patch.name,
    path: patch.path,
    patch,
    start: patch.start,
    lines: diffLines(patch)
      .filter((l) => l.type !== "remove")
      .map((l) => l.text),
  }))
  const file = (path: string, lines: string[]): ProjectFile => ({
    path,
    name: path.split("/").at(-1)!,
    lines,
    start: 1,
  })
  return [
    ...source,
    file("src/" + chat.read, [
      "export const ranges = [7, 30]",
      'export const project = "Pulse"',
      'export const feature = "' + chat.test + '"',
    ]),
    file("src/main.tsx", [
      'import { createRoot } from "react-dom/client"',
      'import { App } from "./App"',
      'import "./styles.css"',
      'const root = document.getElementById("root")!',
      "createRoot(root).render(<App />)",
    ]),
    file("src/App.tsx", [
      'import { Dashboard } from "./Dashboard"',
      "export function App() {",
      "  return <Dashboard />",
      "}",
    ]),
    file("src/styles.css", [
      ".dashboard {",
      "  display: grid;",
      "  grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));",
      "  gap: 1rem;",
      "}",
    ]),
    file("tests/" + chat.test + ".test.ts", [
      'import { test, expect } from "vitest"',
      'test("loads the ' + chat.test + ' view", () => {',
      '  expect(screen.getByText("Pulse")).toBeTruthy()',
      "})",
    ]),
    file("index.html", [
      "<!doctype html>",
      "<title>Pulse</title>",
      '<div id="root"></div>',
      '<script type="module" src="/src/main.tsx"></script>',
    ]),
    file("package.json", [
      "{",
      '  "name": "pulse",',
      '  "scripts": {',
      '    "dev": "vite --port 3000",',
      '    "test": "vitest run"',
      "  }",
      "}",
    ]),
    file("tsconfig.json", [
      "{",
      '  "compilerOptions": {',
      '    "strict": true,',
      '    "jsx": "react-jsx"',
      "  }",
      "}",
    ]),
    file("README.md", [
      "# Pulse",
      "",
      "Local analytics workspace.",
      "",
      "Run npm run dev to preview Pulse.",
      "Run npm test to check changes.",
    ]),
  ]
}
