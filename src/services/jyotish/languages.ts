// Jyotish Mitra round 2: the 50 languages Skrim already offers in Vibes'
// Language Rooms (22 Indian + 28 world, English included). Explanations can
// be written in any of them; a language shows to users only for the texts
// that have been approved in it (otherwise English is shown).
export const JYOTISH_LANGUAGES: Array<{ code: string; name: string }> = [
  { code: "en", name: "English" },
  { code: "as", name: "Assamese" }, { code: "bn", name: "Bengali" }, { code: "brx", name: "Bodo" }, { code: "doi", name: "Dogri" },
  { code: "gu", name: "Gujarati" }, { code: "hi", name: "Hindi" }, { code: "kn", name: "Kannada" }, { code: "ks", name: "Kashmiri" },
  { code: "kok", name: "Konkani" }, { code: "mai", name: "Maithili" }, { code: "ml", name: "Malayalam" }, { code: "mni", name: "Manipuri" },
  { code: "mr", name: "Marathi" }, { code: "ne", name: "Nepali" }, { code: "or", name: "Odia" }, { code: "pa", name: "Punjabi" },
  { code: "sa", name: "Sanskrit" }, { code: "sat", name: "Santali" }, { code: "sd", name: "Sindhi" }, { code: "ta", name: "Tamil" },
  { code: "te", name: "Telugu" }, { code: "ur", name: "Urdu" },
  { code: "es", name: "Spanish" }, { code: "fr", name: "French" }, { code: "de", name: "German" }, { code: "pt", name: "Portuguese" },
  { code: "it", name: "Italian" }, { code: "nl", name: "Dutch" }, { code: "ru", name: "Russian" }, { code: "uk", name: "Ukrainian" },
  { code: "pl", name: "Polish" }, { code: "tr", name: "Turkish" }, { code: "ar", name: "Arabic" }, { code: "fa", name: "Persian" },
  { code: "he", name: "Hebrew" }, { code: "zh", name: "Chinese" }, { code: "ja", name: "Japanese" }, { code: "ko", name: "Korean" },
  { code: "id", name: "Indonesian" }, { code: "ms", name: "Malay" }, { code: "th", name: "Thai" }, { code: "vi", name: "Vietnamese" },
  { code: "fil", name: "Filipino" }, { code: "sw", name: "Swahili" }, { code: "el", name: "Greek" }, { code: "sv", name: "Swedish" },
  { code: "ro", name: "Romanian" }, { code: "hu", name: "Hungarian" }, { code: "cs", name: "Czech" },
];
export const JYOTISH_LANGUAGE_CODES = new Set(JYOTISH_LANGUAGES.map((l) => l.code));
/** Right-to-left scripts (the app and the PDF lay these out right to left). */
export const RTL_LANGUAGES = new Set(["ur", "ks", "sd", "ar", "fa", "he"]);
