import { useEffect } from "react"
import { create } from "zustand"
import type { SecretPatch, SecretStorage, Settings } from "@betterc0de/schema"
import { getSettings, updateSettings } from "@/services/backend/coreApi"
import { handleError } from "@/lib/errors"
import { useLocalSpeechStore } from "@/lib/local-speech/speech-engine"

/** Detect system language and map to the closest Deepgram language code */
function detectSystemLanguage(): string {
  const nav = typeof navigator !== "undefined" ? navigator.language : "en"
  // Try exact match first (e.g. "en-US", "pt-BR", "es-419", "fr-CA")
  const exact = nav.replace("_", "-")
  const deepgramExact = new Set([
    "en",
    "en-US",
    "en-GB",
    "en-AU",
    "en-IN",
    "en-NZ",
    "es",
    "es-419",
    "fr",
    "fr-CA",
    "de",
    "de-CH",
    "pt",
    "pt-BR",
    "zh",
    "zh-CN",
    "zh-TW",
    "ja",
    "ko",
    "hi",
    "hi-Latn",
    "ta",
    "bn",
    "gu",
    "kn",
    "ml",
    "mr",
    "pa",
    "te",
    "id",
    "ms",
    "th",
    "vi",
    "tl",
    "ru",
    "uk",
    "pl",
    "cs",
    "sk",
    "bg",
    "hr",
    "sr",
    "sl",
    "sv",
    "no",
    "da",
    "fi",
    "nl",
    "nl-BE",
    "it",
    "el",
    "ro",
    "hu",
    "ca",
    "lt",
    "lv",
    "et",
    "tr",
    "az",
    "kk",
    "ar",
    "he",
    "fa",
    "sw",
    "af",
    "mi",
  ])
  if (deepgramExact.has(exact)) return exact

  // Fall back to base language (e.g. "de-DE" → "de", "it-IT" → "it")
  const base = exact.split("-")[0]
  if (deepgramExact.has(base)) return base

  return "en"
}

export type VoiceEngine = "local" | "deepgram"

export interface VoiceState {
  deepgramConfigured: boolean
  deepgramStorage: SecretStorage | null
  micDeviceId: string
  voiceLanguage: string
  /** Where speech is turned into text: this device or Deepgram. */
  voiceEngine: VoiceEngine
  /** Hugging Face id of the local model, empty until one is chosen. */
  localModelId: string
  /** A Deepgram key is available, so the cloud engine can start. */
  deepgramReady: boolean
  loaded: boolean
  loadFailed: boolean

  init: () => Promise<void>
  update: (patch: VoiceUpdate) => Promise<void>
}

type VoiceUpdate = Partial<
  Pick<
    VoiceState,
    "micDeviceId" | "voiceLanguage" | "voiceEngine" | "localModelId"
  >
> & {
  /** Write-only. Omit to keep the stored key, pass an empty string to remove it. */
  deepgramApiKey?: string
}
type VoiceSettingsPatch = Partial<
  Pick<
    Settings,
    | "voice_mic_device_id"
    | "voice_language"
    | "voice_engine"
    | "voice_local_model"
  >
> & {
  deepgram_api_key?: SecretPatch
}

/** A GET and a successful PATCH both return the redacted settings view. */
function voiceSettings(settings: Record<string, unknown>) {
  const stored = readSecretState(settings.deepgram_api_key)
  const deepgramConfigured = stored?.configured === true
  const voiceEngine: VoiceEngine =
    settings.voice_engine === "local" || settings.voice_engine === "deepgram"
      ? settings.voice_engine
      : deepgramConfigured
        ? "deepgram"
        : "local"
  return {
    deepgramConfigured,
    deepgramStorage: stored?.storage ?? null,
    deepgramReady: deepgramConfigured,
    micDeviceId:
      typeof settings.voice_mic_device_id === "string"
        ? settings.voice_mic_device_id
        : "",
    voiceLanguage:
      (typeof settings.voice_language === "string" &&
        settings.voice_language) ||
      detectSystemLanguage(),
    voiceEngine,
    localModelId:
      typeof settings.voice_local_model === "string"
        ? settings.voice_local_model
        : "",
    loaded: true,
    loadFailed: false,
  }
}

function voicePatch(patch: VoiceUpdate): VoiceSettingsPatch {
  const backendPatch: VoiceSettingsPatch = {}
  if (patch.deepgramApiKey !== undefined) {
    const key = patch.deepgramApiKey.trim()
    backendPatch.deepgram_api_key = key ? { set: key } : { clear: true }
  }
  if (patch.micDeviceId !== undefined)
    backendPatch.voice_mic_device_id = patch.micDeviceId
  if (patch.voiceLanguage !== undefined)
    backendPatch.voice_language = patch.voiceLanguage
  if (patch.voiceEngine !== undefined)
    backendPatch.voice_engine = patch.voiceEngine
  if (patch.localModelId !== undefined)
    backendPatch.voice_local_model = patch.localModelId
  return backendPatch
}

let loading: Promise<void> | null = null
let saves = Promise.resolve()

export const useVoiceStore = create<VoiceState>((set, get) => ({
  deepgramConfigured: false,
  deepgramStorage: null,
  micDeviceId: "",
  voiceLanguage: detectSystemLanguage(),
  voiceEngine: "local",
  localModelId: "",
  deepgramReady: false,
  loaded: false,
  loadFailed: false,

  init: () => {
    if (get().loaded) return Promise.resolve()
    if (loading) return loading
    set({ loadFailed: false })
    loading = getSettings()
      .then(
        (settings) => {
          // A save that finished while this older read was in flight wins.
          if (!get().loaded) set(voiceSettings(settings))
        },
        () => {
          if (!get().loaded) set({ loadFailed: true })
        }
      )
      .finally(() => {
        loading = null
      })
    return loading
  },

  update: (patch) => {
    // Serialize writes so closing and reopening the dialog cannot let an old
    // request overwrite a later replacement or removal on disk.
    const request = voicePatch(patch)
    const pending = saves.then(async () => {
      try {
        const saved = voiceSettings(await updateSettings(request))
        set(saved)
        const key = request.deepgram_api_key
        const requiresKey = key
          ? "set" in key
          : request.voice_engine === "deepgram"
        if ((key || requiresKey) && saved.deepgramConfigured !== requiresKey) {
          throw new Error("Deepgram key change was not confirmed")
        }
      } catch {
        // Never forward a request body or a secret echoed by a failed transport.
        const error = new Error(
          "Voice settings could not be saved. Please try again."
        )
        handleError(error, { source: "voice-settings-save" })
        throw error
      }
    })
    saves = pending.catch(() => {})
    return pending
  },
}))

/**
 * Whether the mic can start right away: the chosen local model is
 * downloaded, or Deepgram has a key.
 */
export function useVoiceReady(): boolean {
  const engine = useVoiceStore((s) => s.voiceEngine)
  const deepgramReady = useVoiceStore((s) => s.deepgramReady)
  const localModelId = useVoiceStore((s) => s.localModelId)
  const localReady = useLocalSpeechStore(
    (s) => !!localModelId && !!s.downloaded[localModelId]
  )
  useEffect(() => {
    // Only probe WebGPU and IndexedDB manifests when a local speech model is
    // configured; otherwise `localReady` is always false and the voice setup
    // dialog initializes the local speech store on demand when opened.
    if (engine === "local" && localModelId) {
      void useLocalSpeechStore.getState().init()
    }
  }, [engine, localModelId])
  return engine === "local" ? localReady : deepgramReady
}

function readSecretState(
  value: unknown
): { configured: boolean; storage: "encrypted" | "plaintext" } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const state = value as Record<string, unknown>
  if (typeof state.configured !== "boolean") return null
  if (state.storage !== "encrypted" && state.storage !== "plaintext")
    return null
  return { configured: state.configured, storage: state.storage }
}
