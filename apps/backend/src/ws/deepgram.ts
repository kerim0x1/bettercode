import WebSocket from "ws"

const MAX_QUEUED_BYTES = 2 * 1024 * 1024
const CLOSE_STREAM = '{"type":"CloseStream"}'

function listen(language: string, key: string) {
  const params = new URLSearchParams({
    model: "nova-3",
    language,
    punctuate: "true",
    smart_format: "true",
    interim_results: "true",
    endpointing: "200",
    vad_events: "true",
  })
  return new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, {
    headers: { Authorization: `Token ${key}` },
    handshakeTimeout: 10_000,
    followRedirects: false,
    maxPayload: MAX_QUEUED_BYTES,
    perMessageDeflate: false,
  })
}

/** Only an authenticated desktop may use this fixed-destination speech stream.
 * Some keys can transcribe audio but cannot mint a temporary grant. */
export function relayDeepgram(
  client: WebSocket,
  language: string,
  key: unknown,
  connect = listen
): void {
  client.on("error", () => client.terminate())
  if (typeof key !== "string" || !key.trim()) {
    client.close(4401)
    return
  }
  if (!/^(?:multi|[a-z]{2,3}(?:-[a-zA-Z0-9]{2,4})?)$/.test(language)) {
    client.close(4400)
    return
  }
  let speech: WebSocket
  try {
    speech = connect(language, key.trim())
  } catch {
    client.close(4502)
    return
  }

  let finishing = false
  const stop = (code: number) => {
    if (client.readyState === WebSocket.OPEN) client.close(code)
    if (speech.readyState < WebSocket.CLOSING) speech.terminate()
  }
  client.once("close", () => stop(1000))
  speech.on("error", () => stop(4502))
  speech.once("unexpected-response", (_request, response) => {
    response.resume()
    const status = response.statusCode
    stop(
      status && [400, 401, 402, 403, 429].includes(status)
        ? 4000 + status
        : 4502
    )
  })
  speech.once("open", () => {
    if (client.readyState === WebSocket.OPEN) client.send('{"type":"Ready"}')
    else stop(1000)
  })
  speech.once("close", (code) => stop(finishing && code === 1000 ? 1000 : 4502))
  client.on("message", (data, binary) => {
    if (finishing || speech.readyState !== WebSocket.OPEN) return stop(4400)
    if (speech.bufferedAmount > MAX_QUEUED_BYTES) return stop(4502)
    if (binary) {
      speech.send(data, { binary: true })
    } else if (data.toString() === CLOSE_STREAM) {
      finishing = true
      speech.send(CLOSE_STREAM)
    } else {
      stop(4400)
    }
  })
  speech.on("message", (data, binary) => {
    if (client.readyState !== WebSocket.OPEN) return
    if (client.bufferedAmount > MAX_QUEUED_BYTES || binary) return stop(4502)
    try {
      const result = JSON.parse(data.toString())
      if (result?.type === "Error") return stop(4502)
      if (result?.type !== "Results") return
      const transcript = result.channel?.alternatives?.[0]?.transcript
      if (
        typeof transcript !== "string" ||
        typeof result.is_final !== "boolean"
      )
        return
      client.send(
        JSON.stringify({
          type: "Results",
          is_final: result.is_final,
          channel: { alternatives: [{ transcript }] },
        })
      )
    } catch {
      stop(4502)
    }
  })
}
