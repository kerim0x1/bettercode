import { describe, expect, it } from "vitest"
import {
  commandFileLanguage,
  commandLanguage,
  languageForPath,
  matchPrefixLength,
  planToolOutput,
  splitLineNumbers,
} from "./tool-output-format"

describe("tool output format", () => {
  it("splits a read's running line numbers from its text", () => {
    expect(
      splitLineNumbers("     1→const a = 1\n     2→\n     3→export {}\n")
    ).toEqual({
      firstLine: 1,
      text: "const a = 1\n\nexport {}",
    })
    expect(splitLineNumbers("    12\tfoo\n    13\tbar")).toEqual({
      firstLine: 12,
      text: "foo\nbar",
    })
    expect(splitLineNumbers("12:foo\n40:bar")).toBeNull()
    expect(splitLineNumbers("1\ta\n3\tb")).toBeNull()
  })

  it("highlights a read in the file's language without the model's notes", () => {
    const plan = planToolOutput({
      kind: "read",
      filePath: "C:/bot/commands.yml",
      text: "     1→Ping:\n     2→  Enabled: true\n<system-reminder>\nnote\n</system-reminder>\n",
    })
    expect(plan).toMatchObject({
      text: "Ping:\n  Enabled: true",
      language: "yaml",
      firstLine: 1,
      ansi: false,
    })
  })

  it("keeps terminal colors instead of highlighting", () => {
    const plan = planToolOutput({
      kind: "command",
      command: "docker logs bot",
      text: "\u001b[31mERR\u001b[0m",
    })
    expect(plan).toMatchObject({ ansi: true, language: null, copyText: "ERR" })
  })

  it("recognizes JSON, diffs and printed files from a command", () => {
    expect(
      planToolOutput({
        kind: "command",
        command: "curl -s x",
        text: '{"ok":true}',
      })
    ).toMatchObject({ language: "json", text: '{\n  "ok": true\n}' })
    expect(
      planToolOutput({
        kind: "command",
        command: "git diff",
        text: "diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b",
      }).language
    ).toBe("diff")
    expect(commandFileLanguage("sed -n '1,80p' src/app.tsx")).toBe("tsx")
    expect(commandFileLanguage("sed -n 22p avatar.js | od -c")).toBeNull()
  })

  it("maps file names and shells", () => {
    expect(
      ["a.TSX", "Dockerfile", ".env.local", "x.unknown", "README"].map(
        languageForPath
      )
    ).toEqual(["tsx", "dockerfile", "dotenv", null, null])
    expect(commandLanguage("ls -la")).toBe("shellscript")
    expect(commandLanguage("Get-ChildItem -Recurse")).toBe("powershell")
  })

  it("finds grep prefixes only on paths", () => {
    expect(matchPrefixLength("src/a.ts:12:const x")).toBe(12)
    expect(matchPrefixLength("src/a.ts-13-context")).toBe(12)
    expect(matchPrefixLength("Error: 12: nope")).toBe(0)
  })
})
