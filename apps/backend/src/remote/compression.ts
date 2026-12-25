import { promisify } from "node:util"
import zlib from "node:zlib"
import type { Context, MiddlewareHandler } from "hono"

/**
 * Response compression for paired browsers and phones. The desktop window
 * reads its answers over loopback, where compressing only costs CPU, so the
 * caller's identity decides and not the peer address: Tailscale Serve
 * proxies remote devices through 127.0.0.1.
 *
 * Bodies are compressed whole and asynchronously (zlib's thread pool), so
 * the event loop stays free and `Content-Length` stays exact.
 */

export type ContentEncoding = "br" | "gzip"

const gzip = promisify(zlib.gzip)
const brotli = promisify(zlib.brotliCompress)

const JSON_MIN_BYTES = 8 * 1024
const JSON_QUALITY = { br: 4, gzip: 5 } as const
/** Static files are compressed once and then come from the cache. */
const ASSET_QUALITY = { br: 5, gzip: 6 } as const
const ASSET_CACHE_MAX_BYTES = 16 * 1024 * 1024

/**
 * Routes that answer a remote session with a new credential: pairing links
 * and sessions, shell capabilities, prepared turns. Compressed sizes say
 * something about the text around a secret, so these always go out plain.
 */
const CREDENTIAL_PATHS =
  /^\/api\/v1\/(?:remote\/|shell\/capability$|chat\/persist-user$)/

/** The encoding the client likes best, brotli on a tie; null for neither. */
export function acceptedEncoding(
  header: string | undefined
): ContentEncoding | null {
  const weights = new Map<string, number>()
  for (const entry of (header ?? "").toLowerCase().split(",")) {
    const [name = "", ...parameters] = entry
      .split(";")
      .map((part) => part.trim())
    const weight = parameters.find((parameter) => parameter.startsWith("q="))
    weights.set(name, weight === undefined ? 1 : Number(weight.slice(2)))
  }
  const weightOf = (name: ContentEncoding) =>
    weights.get(name) ?? weights.get("*") ?? 0
  const br = weightOf("br")
  const gz = weightOf("gzip")
  if (br > 0 && br >= gz) return "br"
  return gz > 0 ? "gzip" : null
}

function compress(
  body: Buffer,
  encoding: ContentEncoding,
  quality: Readonly<Record<ContentEncoding, number>>
) {
  if (encoding === "gzip") return gzip(body, { level: quality.gzip })
  return brotli(body, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: quality.br,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length,
    },
  })
}

function isCompressibleJson(c: Context): boolean {
  const { status, headers } = c.res
  return (
    status === 200 &&
    c.req.method !== "HEAD" &&
    /^application\/json\b/i.test(headers.get("Content-Type") ?? "") &&
    !headers.has("Content-Encoding") &&
    !headers.has("Set-Cookie") &&
    !/\bno-(?:store|transform)\b/i.test(headers.get("Cache-Control") ?? "") &&
    !CREDENTIAL_PATHS.test(c.req.path)
  )
}

/** Compresses the JSON answers of the requests `isRemote` picks. */
export function remoteJsonCompression(
  isRemote: (c: Context) => boolean
): MiddlewareHandler {
  return async (c, next) => {
    await next()
    if (!isRemote(c) || !isCompressibleJson(c)) return
    c.res.headers.append("Vary", "Accept-Encoding")
    const encoding = acceptedEncoding(c.req.header("Accept-Encoding"))
    if (!encoding) return

    const headers = new Headers(c.res.headers)
    let body = Buffer.from(await c.res.arrayBuffer())
    if (body.length >= JSON_MIN_BYTES) {
      body = await compress(body, encoding, JSON_QUALITY)
      headers.set("Content-Encoding", encoding)
      const etag = headers.get("ETag")
      // A strong tag promises the same bytes in every encoding.
      if (etag && !etag.startsWith("W/")) headers.set("ETag", `W/${etag}`)
    }
    headers.set("Content-Length", String(body.length))
    // Hono copies the headers of the response it replaces over the new ones.
    c.res = undefined
    c.res = new Response(body, { status: 200, headers })
  }
}

/** Compressed static files; the least recently used go first when full. */
export class CompressedAssetCache {
  private readonly entries = new Map<string, Buffer<ArrayBuffer>>()
  private readonly pending = new Map<string, Promise<Buffer<ArrayBuffer>>>()
  private bytes = 0

  constructor(private readonly maxBytes: number = ASSET_CACHE_MAX_BYTES) {}

  /**
   * The compressed file. `version` names its path and content (size and
   * modification time), so a changed file never gets an old answer. Requests
   * for a file that is being compressed wait for that one run.
   */
  get(
    version: string,
    encoding: ContentEncoding,
    read: () => Promise<Buffer>
  ): Promise<Buffer<ArrayBuffer>> {
    const key = `${encoding}:${version}`
    const hit = this.entries.get(key)
    if (hit) {
      this.entries.delete(key)
      this.entries.set(key, hit)
      return Promise.resolve(hit)
    }
    const running = this.pending.get(key)
    if (running) return running
    const started = read()
      .then((body) => compress(body, encoding, ASSET_QUALITY))
      .then((body) => {
        this.store(key, body)
        return body
      })
      .finally(() => this.pending.delete(key))
    this.pending.set(key, started)
    return started
  }

  private store(key: string, body: Buffer<ArrayBuffer>): void {
    this.entries.set(key, body)
    this.bytes += body.length
    for (const [oldest, entry] of this.entries) {
      if (this.bytes <= this.maxBytes) break
      this.entries.delete(oldest)
      this.bytes -= entry.length
    }
  }
}
