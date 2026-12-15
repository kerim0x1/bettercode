import { z } from "zod"
import { isRecord } from "./json-read"

/** Upper bound for message text and ordinary attachment URLs. */
export const CHAT_MESSAGE_MAX_CHARS = 1024 * 1024

/** The desktop image policy allows 5 MiB of base64, plus the data URL header. */
export const CHAT_ATTACHMENT_MAX_URL_CHARS = 5 * 1024 * 1024 + 1024

/** Entire serialized JSON request, including the message and history. */
export const CHAT_ATTACHMENT_REQUEST_MAX_BYTES = 16 * 1024 * 1024
export const CHAT_REMOTE_REQUEST_MAX_BYTES = 2 * 1024 * 1024

// Importing a thread from the renderer uses POST /threads.
// /conversation-imports carries only IDs.
const ATTACHMENT_POST_PATHS = new Set([
  "/chat/send",
  "/chat/steer",
  "/chat/persist-user",
  "/chat/autonomy/start",
  "/chat/goal",
  "/threads",
])

/** Match contract paths, without the API version prefix. */
export function isChatAttachmentRequest(method: string, path: string): boolean {
  if (method !== "POST") return false
  const pathname = path.split("?", 1)[0]!
  return (
    ATTACHMENT_POST_PATHS.has(pathname) ||
    /^\/threads\/[^/]+\/messages$/.test(pathname)
  )
}

/** Paired clients still send at most 1 MiB per URL, including its header. */
export function exceedsRemoteAttachmentLimit(body: unknown): boolean {
  function oversized(message: unknown): boolean {
    if (!isRecord(message)) return false
    const files = message.attachments ?? message.attachment_metadata
    return (
      Array.isArray(files) &&
      files.some(
        (file) =>
          isRecord(file) &&
          typeof file.url === "string" &&
          file.url.length > CHAT_MESSAGE_MAX_CHARS
      )
    )
  }
  return (
    oversized(body) ||
    (isRecord(body) &&
      Array.isArray(body.messages) &&
      body.messages.some(oversized))
  )
}

/** Most attachments one message may carry. */
export const CHAT_ATTACHMENTS_MAX_COUNT = 32

/**
 * The text a message is sent with when it has attachments but no text, on
 * the desktop and the phone alike.
 */
export const ATTACHMENTS_ONLY_MESSAGE = "Please review the attached file(s)."

/**
 * An attachment on a chat message. Lives in its own module because both the
 * chat contracts and the provider runtime events carry attachments; keeping
 * it here breaks the import cycle between the two.
 */
export const chatAttachmentSchema = z
  .object({
    type: z.string().min(1).max(64).default("file"),
    filename: z.string().max(1_024).nullish(),
    mediaType: z.string().max(256).nullish(),
    url: z
      .string()
      .min(1)
      .max(CHAT_ATTACHMENT_MAX_URL_CHARS)
      .refine(
        (url) => url.length <= CHAT_MESSAGE_MAX_CHARS || /^data:/i.test(url),
        "Only inline attachments can exceed 1 MiB."
      ),
  })
  .strict()
export type ChatAttachment = z.infer<typeof chatAttachmentSchema>

/**
 * An attachment as a transcript read returns it. A light read
 * (`GET /threads/:id/messages?light=1`) replaces an inline `data:` URL with
 * an empty `data:` URL of the same media type and sets `dataOmitted`; the
 * full message (`GET /threads/:id/messages/:messageId`) carries the data.
 * Never send an attachment with `dataOmitted` back to the backend.
 */
export const chatMessageAttachmentSchema = chatAttachmentSchema.extend({
  dataOmitted: z.literal(true).optional(),
})
export type ChatMessageAttachment = z.infer<typeof chatMessageAttachmentSchema>

/** A message's attachments, as `/chat/send` accepts them. */
export const chatAttachmentsSchema = z
  .array(chatAttachmentSchema)
  .max(CHAT_ATTACHMENTS_MAX_COUNT)
