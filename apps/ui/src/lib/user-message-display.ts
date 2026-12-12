/**
 * Display-only clean-up of a user message's text. Chats imported from Claude
 * Code before the import learned to unwrap them can still hold the desktop
 * harness's wrappers around pasted text (`<pasted_content id="…">` and a
 * closing tag that repeats the attributes). The text inside is the person's
 * and stays; the tags go. The saved message, Copy and Edit keep the original.
 */

const WRAPPER_TAGS = ["pasted_content", "scheduled-task"] as const

export function displayUserMessageText(content: string): string {
  let text = content
  for (const tag of WRAPPER_TAGS) {
    if (!text.includes(tag)) continue
    text = text
      .replace(new RegExp(`<${tag}\\b[^>]*>\\n?`, "g"), "")
      .replace(new RegExp(`\\n?</${tag}\\b[^>]*>`, "g"), "")
  }
  return text === content ? content : text.trim()
}
