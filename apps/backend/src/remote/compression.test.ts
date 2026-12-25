import zlib from "node:zlib"
import { Hono } from "hono"
import { describe, expect, it, vi } from "vitest"
import {
  acceptedEncoding,
  CompressedAssetCache,
  remoteJsonCompression,
} from "./compression"

const LARGE = {
  rows: Array.from({ length: 1000 }, (_, id) => ({ id, text: `row ${id}` })),
}
const LARGE_JSON = JSON.stringify(LARGE)

describe("acceptedEncoding", () => {
  it.each([
    [undefined, null],
    ["", null],
    ["identity", null],
    ["deflate", null],
    ["gzip", "gzip"],
    ["gzip, deflate, br", "br"],
    ["GZIP;Q=1.0, BR;Q=0.5", "gzip"],
    ["br;q=0, gzip;q=0.2", "gzip"],
    ["gzip;q=0", null],
    ["*", "br"],
    ["*;q=0", null],
    ["br;q=0, *", "gzip"],
    ["br;q=high, gzip", "gzip"],
  ])("reads %j as %j", (header, expected) => {
    expect(acceptedEncoding(header)).toBe(expected)
  })
})

describe("remoteJsonCompression", () => {
  function fixture() {
    const app = new Hono()
    app.use("*", async (c, next) => {
      c.header("Vary", "Origin")
      await next()
    })
    app.use(
      "/api/*",
      remoteJsonCompression((c) => c.req.header("X-Desktop") !== "1")
    )
    app.get("/api/v1/large", (c) => {
      c.header("ETag", '"abc"')
      c.header("X-Next-Cursor", "next")
      return c.json(LARGE)
    })
    app.get("/api/v1/small", (c) => c.json({ ok: true }))
    app.get("/api/v1/missing", (c) => c.json(LARGE, 404))
    app.get("/api/v1/empty", (c) => c.body(null, 204))
    app.get("/api/v1/events", (c) =>
      c.body(LARGE_JSON, 200, { "Content-Type": "text/event-stream" })
    )
    app.get("/api/v1/archive", (c) =>
      c.body(LARGE_JSON, 200, { "Content-Type": "application/zip" })
    )
    app.get("/api/v1/partial", (c) =>
      c.body(LARGE_JSON, 206, { "Content-Type": "application/json" })
    )
    app.get("/api/v1/encoded", (c) =>
      c.body(zlib.gzipSync(LARGE_JSON), 200, {
        "Content-Type": "application/json",
        "Content-Encoding": "gzip",
      })
    )
    app.get("/api/v1/cookie", (c) => {
      c.header("Set-Cookie", "session=secret")
      return c.json(LARGE)
    })
    app.get("/api/v1/no-store", (c) => {
      c.header("Cache-Control", "private, no-store")
      return c.json(LARGE)
    })
    for (const path of [
      "/api/v1/remote/mobile/pair",
      "/api/v1/shell/capability",
      "/api/v1/chat/persist-user",
    ])
      app.post(path, (c) => c.json(LARGE))
    return app
  }

  const get = (
    path: string,
    headers: Record<string, string> = { "Accept-Encoding": "gzip" },
    method = "GET"
  ) => fixture().request(`/api/v1${path}`, { method, headers })

  it("compresses a large answer and describes it correctly", async () => {
    const response = await get("/large")
    const wire = Buffer.from(await response.arrayBuffer())

    expect(response.headers.get("content-encoding")).toBe("gzip")
    expect(response.headers.get("content-length")).toBe(String(wire.length))
    expect(response.headers.get("vary")).toBe("Origin, Accept-Encoding")
    expect(response.headers.get("etag")).toBe('W/"abc"')
    expect(response.headers.get("x-next-cursor")).toBe("next")
    expect(wire.length).toBeLessThan(LARGE_JSON.length / 2)
    expect(zlib.gunzipSync(wire).toString()).toBe(LARGE_JSON)
  })

  it.each([
    ["without Accept-Encoding", "/large", {}],
    ["when gzip is refused", "/large", { "Accept-Encoding": "gzip;q=0" }],
  ])("stays plain %s but still varies", async (_name, path, headers) => {
    const response = await get(path, headers)
    expect(response.headers.get("content-encoding")).toBeNull()
    expect(response.headers.get("vary")).toBe("Origin, Accept-Encoding")
    expect(response.headers.get("etag")).toBe('"abc"')
    expect(await response.text()).toBe(LARGE_JSON)
  })

  it("leaves the desktop window's answers alone", async () => {
    const response = await get("/large", {
      "Accept-Encoding": "gzip, br",
      "X-Desktop": "1",
    })
    expect(response.headers.get("content-encoding")).toBeNull()
    expect(response.headers.get("vary")).toBe("Origin")
    expect(await response.text()).toBe(LARGE_JSON)
  })

  it("leaves a small answer plain", async () => {
    const response = await get("/small")
    expect(response.headers.get("content-encoding")).toBeNull()
    expect(response.headers.get("content-length")).toBe("11")
    expect(await response.json()).toEqual({ ok: true })
  })

  it.each([
    ["GET", "/missing", 404],
    ["GET", "/empty", 204],
    ["GET", "/events", 200],
    ["GET", "/archive", 200],
    ["GET", "/partial", 206],
    ["GET", "/cookie", 200],
    ["GET", "/no-store", 200],
    ["HEAD", "/large", 200],
    ["POST", "/remote/mobile/pair", 200],
    ["POST", "/shell/capability", 200],
    ["POST", "/chat/persist-user", 200],
  ])("never compresses %s %s", async (method, path, status) => {
    const response = await get(path, { "Accept-Encoding": "gzip, br" }, method)
    expect(response.status).toBe(status)
    expect(response.headers.get("content-encoding")).toBeNull()
  })

  it("does not encode an encoded answer twice", async () => {
    const response = await get("/encoded")
    expect(
      zlib.gunzipSync(Buffer.from(await response.arrayBuffer())).toString()
    ).toBe(LARGE_JSON)
  })
})

describe("CompressedAssetCache", () => {
  // Hardly compressible, so a compressed file stays close to its size.
  const file = (seed: number) =>
    Buffer.from(
      Array.from({ length: 4000 }, (_, i) => (i * i * 31 + seed * i) % 251)
    )

  it("compresses a file once for concurrent and later requests", async () => {
    const cache = new CompressedAssetCache()
    const read = vi.fn(async () => file(1))
    const [first, second] = await Promise.all([
      cache.get("a", "br", read),
      cache.get("a", "br", read),
    ])
    expect(await cache.get("a", "br", read)).toBe(first)
    expect(second).toBe(first)
    expect(read).toHaveBeenCalledTimes(1)
    expect(zlib.brotliDecompressSync(first)).toEqual(file(1))

    await cache.get("a", "gzip", read)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("drops the least recently used files over its limit", async () => {
    const size = zlib.gzipSync(file(1), { level: 6 }).length
    const cache = new CompressedAssetCache(Math.ceil(size * 2.5))
    const read = vi.fn(async (seed: number) => file(seed))
    const get = (seed: number) => cache.get(`${seed}`, "gzip", () => read(seed))
    await get(1)
    await get(2)
    await get(1)
    await get(3)
    read.mockClear()

    await get(1)
    await get(3)
    expect(read).not.toHaveBeenCalled()
    await get(2)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it("tries again after a file could not be read", async () => {
    const cache = new CompressedAssetCache()
    await expect(
      cache.get("a", "gzip", () => Promise.reject(new Error("gone")))
    ).rejects.toThrow("gone")
    await expect(
      cache.get("a", "gzip", async () => file(1))
    ).resolves.toBeInstanceOf(Buffer)
  })
})
