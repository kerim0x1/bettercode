import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

const root = path.resolve(import.meta.dirname, "..")

test("no script type-checks with `tsc -b`, which trusts a stored result it should not", () => {
  for (const file of ["package.json", "apps/ui/package.json"]) {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"))
    for (const [name, command] of Object.entries(scripts)) {
      assert.doesNotMatch(command, /\btsc\s+(?:-b|--build)\b/, `${file}: ${name}`)
    }
  }
})

test("a repeated type check with the UI's options finds errors from outside the project", (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "betterc0de-typecheck-")))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), content)
  }
  const check = () =>
    spawnSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "--noEmit", "-p", "app"], {
      cwd: dir,
      encoding: "utf8",
    })
  write(
    "app/tsconfig.json",
    JSON.stringify({
      extends: path.join(root, "apps/ui/tsconfig.json"),
      compilerOptions: { types: [], tsBuildInfoFile: "./.tsbuildinfo" },
      include: ["src"],
    })
  )
  write(
    "app/src/main.ts",
    'import { limit } from "../../schema/index.ts"\nimport { size } from "dependency"\nexport const total: number = limit + size\n'
  )
  write("schema/index.ts", "export const limit = 1\n")
  write("node_modules/dependency/package.json", '{ "name": "dependency", "types": "index.d.ts" }')
  write("node_modules/dependency/index.d.ts", "export declare const size: number\n")

  const first = check()
  assert.equal(first.status, 0, first.stdout)
  assert.ok(fs.existsSync(path.join(dir, "app/.tsbuildinfo")), "the UI's options store a result")

  write("schema/index.ts", 'export const limit = "1"\n')
  // Twice: a run that failed must not count as checked.
  for (let run = 0; run < 2; run += 1) assert.match(check().stdout, /main\.ts.*TS2322/)

  write("schema/index.ts", "export const limit = 1\n")
  write("node_modules/dependency/index.d.ts", "export declare const size: string\n")
  assert.match(check().stdout, /main\.ts.*TS2322/)
})
