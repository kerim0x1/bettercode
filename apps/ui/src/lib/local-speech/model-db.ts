/**
 * Downloaded speech models, kept in IndexedDB. transformers.js reads and
 * writes model files through `speechModelCache` (its custom-cache hook);
 * the Cache API it would use otherwise is not available to the packaged
 * app's `file://` page. A manifest per model marks a finished download, so
 * files left by a cancelled one are reused but never count as ready.
 *
 * Used from the window and from the speech worker; both see one database.
 */

const DB_NAME = "betterc0de-local-speech"
const DB_VERSION = 1
const FILES = "files"
const MANIFESTS = "manifests"

interface StoredFile {
  readonly url: string
  readonly model: string
  readonly size: number
  readonly type: string
  readonly body: Blob
}

export interface SpeechModelManifest {
  readonly model: string
  /** `SpeechModelVariant.key` the files were downloaded for. */
  readonly variant: string
  readonly bytes: number
  readonly completedAt: number
}

let database: Promise<IDBDatabase> | null = null

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(FILES)) {
        db.createObjectStore(FILES, { keyPath: "url" }).createIndex(
          "model",
          "model"
        )
      }
      if (!db.objectStoreNames.contains(MANIFESTS)) {
        db.createObjectStore(MANIFESTS, { keyPath: "model" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      database = null
      reject(request.error ?? new Error("Could not open the model store"))
    }
  })
  return database
}

function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Model store write aborted"))
  })
}

/** `onnx-community/whisper-small` for a Hugging Face file URL. */
export function modelIdFromUrl(url: string): string | null {
  return (
    /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\//.exec(url)?.[1] ??
    null
  )
}

function requestKey(request: RequestInfo | URL): string {
  if (typeof request === "string") return request
  return request instanceof URL ? request.href : request.url
}

/** The Web Cache subset transformers.js calls (`match` and `put`). */
export const speechModelCache = {
  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const url = requestKey(request)
    if (!modelIdFromUrl(url)) return undefined
    const db = await openDatabase()
    const file = await settle<StoredFile | undefined>(
      db.transaction(FILES).objectStore(FILES).get(url)
    )
    if (!file) return undefined
    return new Response(file.body, {
      headers: {
        "content-type": file.type || "application/octet-stream",
        "content-length": String(file.size),
      },
    })
  },

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const url = requestKey(request)
    const model = modelIdFromUrl(url)
    if (!model) return
    const body = await response.blob()
    const db = await openDatabase()
    const transaction = db.transaction(FILES, "readwrite")
    transaction.objectStore(FILES).put({
      url,
      model,
      size: body.size,
      type: response.headers.get("content-type") ?? "",
      body,
    } satisfies StoredFile)
    await finished(transaction)
  },
}

/** Bytes of every stored file of a model. */
export async function storedModelBytes(model: string): Promise<number> {
  const db = await openDatabase()
  const files = await settle<StoredFile[]>(
    db.transaction(FILES).objectStore(FILES).index("model").getAll(model)
  )
  return files.reduce((total, file) => total + file.size, 0)
}

export async function listManifests(): Promise<SpeechModelManifest[]> {
  const db = await openDatabase()
  return settle<SpeechModelManifest[]>(
    db.transaction(MANIFESTS).objectStore(MANIFESTS).getAll()
  )
}

export async function saveManifest(
  manifest: SpeechModelManifest
): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction(MANIFESTS, "readwrite")
  transaction.objectStore(MANIFESTS).put(manifest)
  await finished(transaction)
}

/** Removes a model's files and its manifest. */
export async function deleteStoredModel(model: string): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction([FILES, MANIFESTS], "readwrite")
  const files = transaction.objectStore(FILES)
  // Deletes are queued from the request's own callback, while the
  // transaction is still active.
  const keys = files.index("model").getAllKeys(model)
  keys.onsuccess = () => {
    for (const key of keys.result) files.delete(key)
  }
  transaction.objectStore(MANIFESTS).delete(model)
  await finished(transaction)
}
