import assert from "node:assert/strict"
import { createRequire } from "node:module"
import test from "node:test"

const { belongsToProject, createDevServerScanner, parseLsof, parseNetstat, parseSs } =
  createRequire(import.meta.url)("../apps/shell/shared/dev-server-scan.cjs")

test("reads listeners from localized netstat output by their foreign address", () => {
  const output = [
    "  Proto  Lokale Adresse         Remoteadresse          Status           PID",
    "  TCP    0.0.0.0:3000           0.0.0.0:0              ABHÖREN          1234",
    "  TCP    [::1]:5173             [::]:0                 LISTENING        5678",
    "  TCP    127.0.0.1:5173         127.0.0.1:55000        HERGESTELLT      5678",
    "  UDP    0.0.0.0:5353           *:*                                     999",
  ].join("\r\n")
  assert.deepEqual(parseNetstat(output), [
    { host: "0.0.0.0", port: 3000, pid: 1234, name: null },
    { host: "::1", port: 5173, pid: 5678, name: null },
  ])
})

test("reads lsof field output and ss rows", () => {
  assert.deepEqual(parseLsof("p12\ncnode\nf20\nn127.0.0.1:5173\nf21\nn[::1]:5173\n"), [
    { host: "127.0.0.1", port: 5173, pid: 12, name: "node" },
    { host: "::1", port: 5173, pid: 12, name: "node" },
  ])
  assert.deepEqual(
    parseSs('LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=12,fd=20))\nLISTEN 0 128 *:3000 *:*'),
    [
      { host: "127.0.0.1", port: 5173, pid: 12, name: "node" },
      { host: "*", port: 3000, pid: null, name: null },
    ]
  )
})

test("matches a server to the project by folder or command line, not a sibling folder", () => {
  const vite = {
    cwd: null,
    commandLine: '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\me\\App\\node_modules\\vite\\bin\\vite.js',
  }
  assert.equal(belongsToProject(vite, "C:\\Users\\me\\app", "win32"), true)
  assert.equal(belongsToProject(vite, "C:\\Users\\me\\ap", "win32"), false)
  assert.equal(belongsToProject({ cwd: "/home/me/app/web", commandLine: "node server.js" }, "/home/me/app", "linux"), true)
  assert.equal(belongsToProject({ cwd: "/home/me/app2", commandLine: "node server.js" }, "/home/me/app", "linux"), false)
  assert.equal(belongsToProject({ cwd: "/home/me/App", commandLine: null }, "/home/me/app", "linux"), false)
})

test("shares one scan between callers and lists the project's servers first", async () => {
  let scans = 0
  let clock = 0
  const scanner = createDevServerScanner({
    platform: "linux",
    now: () => clock,
    scan: async () => {
      scans += 1
      return [
        { url: "http://localhost:3000/", port: 3000, title: "Other", processName: "node", commandLine: "node /srv/other/server.js", cwd: "/srv/other" },
        { url: "http://localhost:5173/", port: 5173, title: "App", processName: "node", commandLine: "node vite", cwd: "/home/me/app" },
      ]
    },
  })
  const first = await scanner.list({ projectPath: "/home/me/app" })
  await scanner.list({ projectPath: "/srv/other" })
  assert.equal(scans, 1)
  assert.deepEqual(
    first.map((server) => [server.port, server.inProject]),
    [
      [5173, true],
      [3000, false],
    ]
  )
  // Command lines and folders never reach the renderer.
  assert.deepEqual(Object.keys(first[0]).sort(), ["inProject", "port", "processName", "title", "url"])
  clock += 10_000
  await scanner.list({ projectPath: null })
  assert.equal(scans, 2)
})
