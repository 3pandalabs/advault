// Hindi + Telugu voiceover for the India pilot: DATA MODEL + PIPELINE HOOK
// ONLY. This module NEVER generates audio and never calls a paid API (spend
// rule). Everything below is "needs native-speaker review before any use".

export const VOICE_LANGUAGES = ["en-IN", "hi", "te"] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];

export const isVoiceLanguage = (v: unknown): v is VoiceLanguage =>
  typeof v === "string" && (VOICE_LANGUAGES as readonly string[]).includes(v);

export const LANGUAGE_LABELS: Record<VoiceLanguage, string> = { "en-IN": "English (India)", hi: "Hindi", te: "Telugu" };

/**
 * Voice mapping table: language -> provider voice. voiceId is null on purpose:
 * choosing a voice means listening to it, which needs spend approval and a
 * native speaker. Fill in after approval.
 */
export const VOICE_MAP: Record<VoiceLanguage, { provider: string; voiceId: string | null; note: string }> = {
  "en-IN": { provider: "unassigned", voiceId: null, note: "Indian-English voice to be chosen" },
  hi: { provider: "unassigned", voiceId: null, note: "Hindi voice to be chosen by a native speaker" },
  te: { provider: "unassigned", voiceId: null, note: "Telugu voice to be chosen by a native speaker" },
};

export const REVIEW_STATUS = "needs_native_review" as const;

export type ScriptTemplate = { category: string; language: "hi" | "te"; reviewStatus: typeof REVIEW_STATUS; lines: string[] };

// {shop} = business name, {area} = city/locality, {offer} = the offer text.
// Drafted by Claude, NOT by a native speaker. Do not use in any ad before review.
export const SCRIPT_TEMPLATES: readonly ScriptTemplate[] = [
  { category: "restaurant", language: "hi", reviewStatus: REVIEW_STATUS, lines: ["{area} में स्वाद का नया ठिकाना: {shop}।", "{offer}", "आज ही आइए, परिवार के साथ।"] },
  { category: "restaurant", language: "te", reviewStatus: REVIEW_STATUS, lines: ["{area} లో రుచికి కొత్త చిరునామా: {shop}.", "{offer}", "ఈ రోజే కుటుంబంతో రండి."] },
  { category: "salon", language: "hi", reviewStatus: REVIEW_STATUS, lines: ["{area} में नया लुक चाहिए? {shop} में आइए।", "{offer}", "आज ही अपनी अपॉइंटमेंट बुक करें।"] },
  { category: "salon", language: "te", reviewStatus: REVIEW_STATUS, lines: ["{area} లో కొత్త లుక్ కావాలా? {shop} కి రండి.", "{offer}", "ఈ రోజే మీ అపాయింట్‌మెంట్ బుక్ చేసుకోండి."] },
  { category: "clinic", language: "hi", reviewStatus: REVIEW_STATUS, lines: ["{area} में आपके पास: {shop}।", "{offer}", "अपनी जाँच के लिए आज ही संपर्क करें।"] },
  { category: "clinic", language: "te", reviewStatus: REVIEW_STATUS, lines: ["{area} లో మీకు దగ్గరలో: {shop}.", "{offer}", "మీ పరీక్ష కోసం ఈ రోజే సంప్రదించండి."] },
  { category: "tutor", language: "hi", reviewStatus: REVIEW_STATUS, lines: ["{area} में बेहतर पढ़ाई के लिए: {shop}।", "{offer}", "आज ही अपना डेमो क्लास बुक करें।"] },
  { category: "tutor", language: "te", reviewStatus: REVIEW_STATUS, lines: ["{area} లో మెరుగైన చదువు కోసం: {shop}.", "{offer}", "ఈ రోజే మీ డెమో క్లాస్ బుక్ చేసుకోండి."] },
] as const;

export function scriptTemplateFor(category: string, language: VoiceLanguage): ScriptTemplate | null {
  return SCRIPT_TEMPLATES.find((t) => t.category === category && t.language === language) ?? null;
}

export function fillTemplate(t: ScriptTemplate, v: { shop: string; area: string; offer: string }): string[] {
  return t.lines.map((l) => l.replaceAll("{shop}", v.shop).replaceAll("{area}", v.area).replaceAll("{offer}", v.offer));
}

export type VoiceStepResult = { status: "skipped" } | { status: "pending"; language: VoiceLanguage; reason: string };

/**
 * The pipeline hook. English (or no language) is the existing path (skipped
 * here). Hindi/Telugu records "pending" and returns NO audio: the caller must
 * not synthesize anything. This function does no I/O at all.
 */
export function planVoiceover(language: string | null | undefined): VoiceStepResult {
  if (!isVoiceLanguage(language) || language === "en-IN") return { status: "skipped" };
  return { status: "pending", language, reason: "pending, needs spend approval + native review" };
}
