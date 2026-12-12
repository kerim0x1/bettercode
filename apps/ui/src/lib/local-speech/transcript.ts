/**
 * What Whisper writes for silence, music or noise instead of words, such
 * as "[BLANK_AUDIO]", "(music)" or "[Applause]".
 */
const NON_SPEECH = /^[[(][^\])]*[\])]$/

/** One line of dictated text, or "" when the model heard no words. */
export function cleanTranscript(text: string): string {
  const trimmed = text.replace(/\s+/g, " ").trim()
  return NON_SPEECH.test(trimmed) ? "" : trimmed
}
