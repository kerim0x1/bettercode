import type { SpeechDtype, SpeechRuntime } from "./catalog"

/** Messages between the window and `speech.worker.ts`, matched by `id`. */
export type SpeechWorkerRequest =
  | {
      readonly type: "load"
      readonly id: number
      readonly model: string
      readonly device: SpeechRuntime["device"]
      readonly encoder: SpeechDtype
      readonly decoder: SpeechDtype
      readonly englishOnly: boolean
    }
  | {
      readonly type: "transcribe"
      readonly id: number
      /** Must be the loaded model; a download may have replaced it. */
      readonly model: string
      /** 16 kHz mono PCM. */
      readonly audio: Float32Array
      /** Whisper language code, `null` to detect it. */
      readonly language: string | null
    }

export type SpeechWorkerResponse =
  | {
      readonly type: "progress"
      readonly id: number
      readonly file: string
      readonly loaded: number
      readonly total: number
    }
  | { readonly type: "loaded"; readonly id: number }
  | { readonly type: "result"; readonly id: number; readonly text: string }
  | { readonly type: "error"; readonly id: number; readonly message: string }
