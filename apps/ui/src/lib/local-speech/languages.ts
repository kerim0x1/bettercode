/**
 * Languages for voice input. The stored `voice_language` setting is shared
 * with Deepgram, so it may hold a regional code ("de-CH") or Deepgram's
 * automatic detection ("multi"); Whisper takes the base code.
 */

/** Every language Whisper transcribes, by the code its tokenizer uses. */
// prettier-ignore
export const WHISPER_LANGUAGE_CODES: ReadonlyArray<string> = [
  "en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca",
  "nl", "ar", "sv", "it", "id", "hi", "fi", "vi", "he", "uk", "el", "ms",
  "cs", "ro", "da", "hu", "ta", "no", "th", "ur", "hr", "bg", "lt", "la",
  "mi", "ml", "cy", "sk", "te", "fa", "lv", "bn", "sr", "az", "sl", "kn",
  "et", "mk", "br", "eu", "is", "hy", "ne", "mn", "bs", "kk", "sq", "sw",
  "gl", "mr", "pa", "si", "km", "sn", "yo", "so", "af", "oc", "ka", "be",
  "tg", "sd", "gu", "am", "yi", "lo", "uz", "fo", "ht", "ps", "tk", "nn",
  "mt", "sa", "lb", "my", "bo", "tl", "mg", "as", "tt", "haw", "ln", "ha",
  "ba", "jw", "su", "yue",
]

/** Shown as chips; the rest sit in "More languages". */
// prettier-ignore
export const POPULAR_LANGUAGE_CODES: ReadonlyArray<string> = [
  "en", "de", "fr", "es", "it", "pt", "nl", "pl", "tr", "ru", "uk", "ja",
  "zh", "ko", "ar", "hi",
]

/** The stored value for automatic detection, as Deepgram names it. */
export const AUTO_LANGUAGE = "multi"

const WHISPER_CODES = new Set(WHISPER_LANGUAGE_CODES)

/** Whisper's code for a stored language, `null` for automatic detection. */
export function whisperLanguage(
  stored: string | null | undefined
): string | null {
  const base = (stored ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? ""
  if (!base || base === AUTO_LANGUAGE || base === "auto") return null
  return WHISPER_CODES.has(base) ? base : null
}

/** Codes `Intl.DisplayNames` does not know under Whisper's spelling. */
const NAME_OVERRIDES: Record<string, string> = {
  jw: "Javanese",
  haw: "Hawaiian",
  yue: "Cantonese",
}

function displayName(code: string, locale: string): string | null {
  try {
    const name = new Intl.DisplayNames([locale], { type: "language" }).of(code)
    if (!name || name === code) return null
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
  } catch {
    return null
  }
}

/** The language's English name, e.g. "German". */
export function languageEnglishName(code: string): string {
  return NAME_OVERRIDES[code] ?? displayName(code, "en") ?? code.toUpperCase()
}

/** The language's own name, e.g. "Deutsch". */
export function languageNativeName(code: string): string {
  return displayName(code, code) ?? languageEnglishName(code)
}
