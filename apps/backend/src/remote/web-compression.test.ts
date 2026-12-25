import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import zlib from "node:zlib"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ServerConfig } from "../config"
import { registerRemoteWebRoutes } from "./web"

const SCRIPT = "export const label = 'panel'\n".repeat(400)

let root: string
let app: Hono

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "betterc0de-web-compression-"))
  )
  fs.mkdirSync(path.join(root, "assets"))
  fs.writeFileSync(
    path.join(root, "index.html"),
    `<html><head></head><body>${"app ".repeat(1000)}</body></html>`
  )
  for (const name of ["index.js", "photo.png"])
    fs.writeFileSync(path.join(root, "assets", name), SCRIPT)
  fs.writeFileSync(path.join(root, "assets", "small.js"), "run()")
  app = new Hono()
  registerRemoteWebRoutes(
    app,
    { host: "0.0.0.0", port: 4773 } as ServerConfig,
    root
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

const accept = (encoding: string) => ({
  headers: { "Accept-Encoding": encoding },
})

describe("remote web host compression", () => {
  it.each([
    ["gzip, deflate, br", "br", zlib.brotliDecompressSync],
    ["gzip", "gzip", zlib.gunzipSync],
  ])("answers %j with %s", async (header, encoding, decompress) => {
    const response = await app.request("/assets/index.js", accept(header))
    const wire = Buffer.from(await response.arrayBuffer())

    expect(response.headers.get("content-encoding")).toBe(encoding)
    expect(response.headers.get("content-length")).toBe(String(wire.length))
    expect(response.headers.get("vary")).toBe("Accept-Encoding")
    expect(response.headers.get("cache-control")).toContain("immutable")
    expect(response.headers.get("content-type")).toContain("text/javascript")
    expect(wire.length).toBeLessThan(SCRIPT.length / 2)
    expect(decompress(wire).toString()).toBe(SCRIPT)
  })

  it("keeps a compressed file until the file changes and closes it each time", async () => {
    const script = path.join(root, "assets", "index.js")
    const changed = SCRIPT.replaceAll("panel", "queue")
    const at = new Date("2026-10-07T00:00:00.000Z")
    fs.utimesSync(script, at, at)
    const open = vi.spyOn(fs.promises, "open")
    const load = async () => {
      const response = await app.request("/assets/index.js", accept("gzip"))
      const wire = Buffer.from(await response.arrayBuffer())
      return zlib.gunzipSync(wire).toString()
    }

    expect(await load()).toBe(SCRIPT)
    // Same size and time: only the cache can still know the old content.
    fs.writeFileSync(script, changed)
    fs.utimesSync(script, at, at)
    expect(await load()).toBe(SCRIPT)

    const later = new Date("2026-10-07T00:01:00.000Z")
    fs.utimesSync(script, later, later)
    expect(await load()).toBe(changed)

    const handles = await Promise.all(
      open.mock.results.map((result) => result.value)
    )
    expect(handles.map((handle) => handle.fd)).toEqual([-1, -1, -1])
  })

  it("sends everything else as it is", async () => {
    const plain = async (route: string, init: RequestInit) => {
      const response = await app.request(route, init)
      expect(response.status).toBe(200)
      expect(response.headers.get("content-encoding")).toBeNull()
      return response
    }
    const all = accept("gzip, br")

    const image = await plain("/assets/photo.png", all)
    expect(image.headers.get("vary")).toBeNull()
    await image.text()
    await (await plain("/assets/small.js", all)).text()
    // The page carries a nonce that is new for every answer.
    await plain("/", all)
    const head = await plain("/assets/index.js", { ...all, method: "HEAD" })
    expect(head.headers.get("content-length")).toBe(String(SCRIPT.length))
    const range = { ...all.headers, Range: "bytes=0-9" }
    expect(
      await (await plain("/assets/index.js", { headers: range })).text()
    ).toBe(SCRIPT)

    const unaware = await plain("/assets/index.js", {})
    expect(unaware.headers.get("vary")).toBe("Accept-Encoding")
    expect(await unaware.text()).toBe(SCRIPT)
  })
})
