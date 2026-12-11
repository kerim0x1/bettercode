/** Every language Deepgram's Nova-3 transcribes, with regional variants. */
export const DEEPGRAM_LANGUAGES = [
  // Global / Multi
  { code: "multi", label: "Automatic Detection", flag: "🌍" },
  // English variants
  { code: "en", label: "English", flag: "🇺🇸" },
  { code: "en-US", label: "English (US)", flag: "🇺🇸" },
  { code: "en-GB", label: "English (UK)", flag: "🇬🇧" },
  { code: "en-AU", label: "English (Australia)", flag: "🇦🇺" },
  { code: "en-IN", label: "English (India)", flag: "🇮🇳" },
  { code: "en-NZ", label: "English (New Zealand)", flag: "🇳🇿" },
  // Spanish
  { code: "es", label: "Spanish", flag: "🇪🇸" },
  { code: "es-419", label: "Spanish (Latin America)", flag: "🌎" },
  // French
  { code: "fr", label: "French", flag: "🇫🇷" },
  { code: "fr-CA", label: "French (Canada)", flag: "🇨🇦" },
  // German
  { code: "de", label: "German", flag: "🇩🇪" },
  { code: "de-CH", label: "German (Switzerland)", flag: "🇨🇭" },
  // Portuguese
  { code: "pt", label: "Portuguese", flag: "🇵🇹" },
  { code: "pt-BR", label: "Portuguese (Brazil)", flag: "🇧🇷" },
  // Chinese
  { code: "zh", label: "Chinese (Mandarin)", flag: "🇨🇳" },
  { code: "zh-CN", label: "Chinese (Simplified)", flag: "🇨🇳" },
  { code: "zh-TW", label: "Chinese (Traditional)", flag: "🇹🇼" },
  // East Asian
  { code: "ja", label: "Japanese", flag: "🇯🇵" },
  { code: "ko", label: "Korean", flag: "🇰🇷" },
  // South Asian
  { code: "hi", label: "Hindi", flag: "🇮🇳" },
  { code: "hi-Latn", label: "Hindi (Romanized)", flag: "🇮🇳" },
  { code: "ta", label: "Tamil", flag: "🇮🇳" },
  { code: "bn", label: "Bengali", flag: "🇧🇩" },
  { code: "gu", label: "Gujarati", flag: "🇮🇳" },
  { code: "kn", label: "Kannada", flag: "🇮🇳" },
  { code: "ml", label: "Malayalam", flag: "🇮🇳" },
  { code: "mr", label: "Marathi", flag: "🇮🇳" },
  { code: "pa", label: "Punjabi", flag: "🇮🇳" },
  { code: "te", label: "Telugu", flag: "🇮🇳" },
  // Southeast Asian
  { code: "id", label: "Indonesian", flag: "🇮🇩" },
  { code: "ms", label: "Malay", flag: "🇲🇾" },
  { code: "th", label: "Thai", flag: "🇹🇭" },
  { code: "vi", label: "Vietnamese", flag: "🇻🇳" },
  { code: "tl", label: "Tagalog", flag: "🇵🇭" },
  // Slavic
  { code: "ru", label: "Russian", flag: "🇷🇺" },
  { code: "uk", label: "Ukrainian", flag: "🇺🇦" },
  { code: "pl", label: "Polish", flag: "🇵🇱" },
  { code: "cs", label: "Czech", flag: "🇨🇿" },
  { code: "sk", label: "Slovak", flag: "🇸🇰" },
  { code: "bg", label: "Bulgarian", flag: "🇧🇬" },
  { code: "hr", label: "Croatian", flag: "🇭🇷" },
  { code: "sr", label: "Serbian", flag: "🇷🇸" },
  { code: "sl", label: "Slovenian", flag: "🇸🇮" },
  // Nordic
  { code: "sv", label: "Swedish", flag: "🇸🇪" },
  { code: "no", label: "Norwegian", flag: "🇳🇴" },
  { code: "da", label: "Danish", flag: "🇩🇰" },
  { code: "fi", label: "Finnish", flag: "🇫🇮" },
  // Other European
  { code: "nl", label: "Dutch", flag: "🇳🇱" },
  { code: "nl-BE", label: "Flemish", flag: "🇧🇪" },
  { code: "it", label: "Italian", flag: "🇮🇹" },
  { code: "el", label: "Greek", flag: "🇬🇷" },
  { code: "ro", label: "Romanian", flag: "🇷🇴" },
  { code: "hu", label: "Hungarian", flag: "🇭🇺" },
  { code: "ca", label: "Catalan", flag: "🏴" },
  { code: "lt", label: "Lithuanian", flag: "🇱🇹" },
  { code: "lv", label: "Latvian", flag: "🇱🇻" },
  { code: "et", label: "Estonian", flag: "🇪🇪" },
  // Turkic
  { code: "tr", label: "Turkish", flag: "🇹🇷" },
  { code: "az", label: "Azerbaijani", flag: "🇦🇿" },
  { code: "kk", label: "Kazakh", flag: "🇰🇿" },
  // Semitic / Middle Eastern
  { code: "ar", label: "Arabic", flag: "🇸🇦" },
  { code: "he", label: "Hebrew", flag: "🇮🇱" },
  { code: "fa", label: "Persian", flag: "🇮🇷" },
  // African
  { code: "sw", label: "Swahili", flag: "🇰🇪" },
  { code: "af", label: "Afrikaans", flag: "🇿🇦" },
  // Pacific
  { code: "mi", label: "Maori", flag: "🇳🇿" },
] as const
