import { describe, expect, it } from "vitest"
import {
  LOCAL_SPEECH_MODELS,
  findLocalSpeechModel,
  formatModelSize,
  modelSupportsLanguage,
  modelVariant,
  recommendedModelId,
} from "./catalog"
import {
  POPULAR_LANGUAGE_CODES,
  WHISPER_LANGUAGE_CODES,
  languageEnglishName,
  languageNativeName,
  whisperLanguage,
} from "./languages"
import { cleanTranscript } from "./transcript"

const gpu = { device: "webgpu", fp16: false } as const
const gpuF16 = { device: "webgpu", fp16: true } as const
const cpu = { device: "wasm", fp16: false } as const

describe("local speech catalog", () => {
  it("lists each model once, with every variant sized", () => {
    const ids = LOCAL_SPEECH_MODELS.map((model) => model.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const model of LOCAL_SPEECH_MODELS) {
      expect(model.id).toMatch(/^onnx-community\/whisper-/)
      expect(model.gpu.sizeMb).toBeGreaterThan(0)
      expect(model.cpu.sizeMb).toBeGreaterThan(0)
      expect(model.englishOnly).toBe(model.id.endsWith(".en"))
    }
  })

  it("picks the precision the device can run", () => {
    const turbo = findLocalSpeechModel("onnx-community/whisper-large-v3-turbo")!
    expect(modelVariant(turbo, gpuF16).key).toBe("gpu-f16")
    expect(modelVariant(turbo, gpu).key).toBe("gpu")
    expect(modelVariant(turbo, cpu)).toMatchObject({
      key: "cpu",
      device: "wasm",
    })
    const small = findLocalSpeechModel("onnx-community/whisper-small")!
    expect(modelVariant(small, gpuF16).key).toBe("gpu")
  })

  it("recommends a model that keeps live text fluent", () => {
    expect(findLocalSpeechModel(recommendedModelId(gpu))?.needsGpu).toBe(true)
    expect(findLocalSpeechModel(recommendedModelId(cpu))?.needsGpu).toBeFalsy()
  })

  it("only offers English-only models for English", () => {
    const english = findLocalSpeechModel("onnx-community/whisper-base.en")!
    expect(modelSupportsLanguage(english, "en")).toBe(true)
    expect(modelSupportsLanguage(english, "de")).toBe(false)
    expect(modelSupportsLanguage(english, null)).toBe(false)
  })

  it("formats download sizes", () => {
    expect(formatModelSize(562)).toBe("562 MB")
    expect(formatModelSize(1537)).toBe("1.5 GB")
  })
})

describe("voice languages", () => {
  it("maps stored Deepgram codes to Whisper's", () => {
    expect(whisperLanguage("de")).toBe("de")
    expect(whisperLanguage("de-CH")).toBe("de")
    expect(whisperLanguage("en-US")).toBe("en")
    expect(whisperLanguage("hi-Latn")).toBe("hi")
    expect(whisperLanguage("multi")).toBeNull()
    expect(whisperLanguage("")).toBeNull()
    expect(whisperLanguage("xx")).toBeNull()
  })

  it("offers popular languages Whisper knows", () => {
    for (const code of POPULAR_LANGUAGE_CODES) {
      expect(WHISPER_LANGUAGE_CODES).toContain(code)
    }
    expect(new Set(WHISPER_LANGUAGE_CODES).size).toBe(
      WHISPER_LANGUAGE_CODES.length
    )
  })

  it("names languages in English and in their own words", () => {
    expect(languageEnglishName("de")).toBe("German")
    expect(languageNativeName("de")).toBe("Deutsch")
    expect(languageNativeName("fr")).toBe("Français")
    expect(languageEnglishName("jw")).toBe("Javanese")
  })
})

describe("cleanTranscript", () => {
  it("drops what Whisper writes for silence or noise", () => {
    expect(cleanTranscript(" [BLANK_AUDIO] ")).toBe("")
    expect(cleanTranscript("(music)")).toBe("")
    expect(cleanTranscript("  Hallo   Welt ")).toBe("Hallo Welt")
    expect(cleanTranscript("Use [brackets] in code")).toBe(
      "Use [brackets] in code"
    )
  })
})
