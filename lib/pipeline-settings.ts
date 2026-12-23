/**
 * User-adjustable switches for the question-answering pipeline.
 *
 * The defaults reproduce the pipeline's standard behaviour, so a missing or
 * partial settings object is always safe. Everything read from storage goes
 * through `sanitizePipelineSettings`.
 */
import type { VisualProvider } from "./visual-embed"

/** How pictures are matched to a question by their looks, if at all. */
export type ImageMatching = "off" | VisualProvider

export const IMAGE_MATCHING: readonly ImageMatching[] = ["off", "local", "googleai", "voyage", "cohere"]

export interface RAGPipelineSettings {
  /** One AI call per question; overrides the AI-powered steps below. */
  fastMode: boolean
  /** Show the answer while it is being written. */
  streamingEnabled: boolean
  /** Length limits, control-character clean-up and prompt-injection warnings. */
  inputGuardrailsEnabled: boolean
  /** Redaction of sensitive values that are not in the sources, and answer warnings. */
  outputGuardrailsEnabled: boolean
  rateLimitEnabled: boolean
  rateLimitMaxPerMinute: number
  /** Turn follow-ups ("what does it cost?") into standalone questions. */
  contextResolutionEnabled: boolean
  /** The "query writer": rewrites the question and adds alternative phrasings. */
  queryRewriteEnabled: boolean
  hydeEnabled: boolean
  stepBackEnabled: boolean
  factCheckEnabled: boolean
  /** Let the model add an A2UI interface (figures, tabs, choices, follow-up buttons) to an answer. */
  interactiveAnswersEnabled: boolean
  /** How often a draft that fails the fact check may be rewritten. */
  maxRevisions: 0 | 1 | 2
  queryCacheEnabled: boolean
  /** Tokens of document text sent with a question; "auto" scales with difficulty. */
  tokenBudget: number | "auto"
  /** Chunks retrieved per question; "auto" depends on the question type. */
  topK: number | "auto"
  /** Chunks scoring below this share of the best match are dropped. */
  relativeFloor: number
  /** Characters per chunk. Applies to documents processed from now on. */
  chunkSize: number
  chunkOverlap: number
  /** Tesseract language code(s), e.g. "eng" or "eng+deu". */
  ocrLanguage: string
  /** Send matching images to the model along with the text. */
  visionEnabled: boolean
  imageMatching: ImageMatching
}

export const DEFAULT_PIPELINE_SETTINGS: Readonly<RAGPipelineSettings> = Object.freeze({
  fastMode: false,
  streamingEnabled: true,
  inputGuardrailsEnabled: true,
  outputGuardrailsEnabled: true,
  rateLimitEnabled: true,
  rateLimitMaxPerMinute: 30,
  contextResolutionEnabled: true,
  queryRewriteEnabled: true,
  hydeEnabled: true,
  stepBackEnabled: true,
  factCheckEnabled: true,
  interactiveAnswersEnabled: true,
  maxRevisions: 1,
  queryCacheEnabled: true,
  tokenBudget: "auto",
  topK: "auto",
  relativeFloor: 0.5,
  chunkSize: 1000,
  chunkOverlap: 100,
  ocrLanguage: "eng",
  visionEnabled: false,
  imageMatching: "off",
})

export const PIPELINE_LIMITS = {
  rateLimitMaxPerMinute: { min: 1, max: 120 },
  tokenBudget: { min: 1000, max: 64000 },
  topK: { min: 1, max: 30 },
  relativeFloor: { min: 0, max: 0.95 },
  chunkSize: { min: 200, max: 4000 },
  chunkOverlap: { min: 0, max: 1000 },
} as const

function clamp(value: unknown, { min, max }: { min: number; max: number }, fallback: number, integer = true): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  const n = Math.min(max, Math.max(min, value))
  return integer ? Math.round(n) : n
}

/** Coerce anything (old storage, hand-edited JSON) into valid settings. */
export function sanitizePipelineSettings(raw: unknown): RAGPipelineSettings {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_PIPELINE_SETTINGS
  const bool = (key: keyof RAGPipelineSettings) =>
    typeof input[key] === "boolean" ? (input[key] as boolean) : (d[key] as boolean)

  const chunkSize = clamp(input.chunkSize, PIPELINE_LIMITS.chunkSize, d.chunkSize)
  const ocrLanguage = typeof input.ocrLanguage === "string" ? input.ocrLanguage.trim() : ""

  return {
    fastMode: bool("fastMode"),
    streamingEnabled: bool("streamingEnabled"),
    inputGuardrailsEnabled: bool("inputGuardrailsEnabled"),
    outputGuardrailsEnabled: bool("outputGuardrailsEnabled"),
    rateLimitEnabled: bool("rateLimitEnabled"),
    rateLimitMaxPerMinute: clamp(input.rateLimitMaxPerMinute, PIPELINE_LIMITS.rateLimitMaxPerMinute, d.rateLimitMaxPerMinute),
    contextResolutionEnabled: bool("contextResolutionEnabled"),
    queryRewriteEnabled: bool("queryRewriteEnabled"),
    hydeEnabled: bool("hydeEnabled"),
    stepBackEnabled: bool("stepBackEnabled"),
    factCheckEnabled: bool("factCheckEnabled"),
    interactiveAnswersEnabled: bool("interactiveAnswersEnabled"),
    maxRevisions: input.maxRevisions === 0 || input.maxRevisions === 1 || input.maxRevisions === 2 ? input.maxRevisions : d.maxRevisions,
    queryCacheEnabled: bool("queryCacheEnabled"),
    tokenBudget: typeof input.tokenBudget === "number" ? clamp(input.tokenBudget, PIPELINE_LIMITS.tokenBudget, 4000) : "auto",
    topK: typeof input.topK === "number" ? clamp(input.topK, PIPELINE_LIMITS.topK, 8) : "auto",
    relativeFloor: clamp(input.relativeFloor, PIPELINE_LIMITS.relativeFloor, d.relativeFloor, false),
    chunkSize,
    // An overlap of half a chunk or more makes chunking crawl or never advance.
    chunkOverlap: Math.min(clamp(input.chunkOverlap, PIPELINE_LIMITS.chunkOverlap, d.chunkOverlap), Math.floor(chunkSize / 2)),
    ocrLanguage: /^[a-zA-Z_]{3,12}(\+[a-zA-Z_]{3,12}){0,4}$/.test(ocrLanguage) ? ocrLanguage : d.ocrLanguage,
    visionEnabled: bool("visionEnabled"),
    imageMatching: IMAGE_MATCHING.find((mode) => mode === input.imageMatching) ?? d.imageMatching,
  }
}

/** What a run actually does: fast mode switches the AI-powered steps off. */
export function effectivePipelineSettings(settings: RAGPipelineSettings): RAGPipelineSettings {
  if (!settings.fastMode) return settings
  return {
    ...settings,
    contextResolutionEnabled: false,
    queryRewriteEnabled: false,
    hydeEnabled: false,
    stepBackEnabled: false,
    factCheckEnabled: false,
    maxRevisions: 0,
  }
}

/** Upper bound on chat calls for one question, shown next to the switches. */
export function maxAiCalls(settings: RAGPipelineSettings): number {
  const s = effectivePipelineSettings(settings)
  const count = (on: boolean) => (on ? 1 : 0)
  return (
    1 +
    count(s.contextResolutionEnabled) +
    count(s.queryRewriteEnabled) +
    count(s.hydeEnabled) +
    count(s.stepBackEnabled) +
    (s.factCheckEnabled ? 1 + s.maxRevisions * 2 : 0)
  )
}
