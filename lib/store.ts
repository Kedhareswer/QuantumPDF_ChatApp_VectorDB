import { AIClient, type EmbeddingConfig } from "./ai-client"
import { sanitizePipelineSettings, DEFAULT_PIPELINE_SETTINGS, type RAGPipelineSettings } from "./pipeline-settings"
import type { ImageRef } from "./image-library"
import type { DocumentMetadata, PipelinePhase } from "./rag-engine"
import { create } from "zustand"
import { persist } from "zustand/middleware"

interface RetrievedChunk {
  content: string
  source: string
  similarity: number
  documentId?: string
  documentName?: string
  page?: number
  /** Last page the chunk covers, when it spans several (citations read "p.4–5"). */
  pageEnd?: number
  /** Heading or sheet name for non-PDF chunks (citations read "[file, Section]"). */
  section?: string
  bbox?: unknown
  level?: number
  chunkType?: string
}

export interface Message {
  id: string
  role: "user" | "assistant"
  content: string
  timestamp: Date
  sources?: string[]
  metadata?: {
    /** Set while the answer is being produced; never saved. */
    streaming?: { phase: PipelinePhase }
    /** The user pressed Stop before the answer (or its fact check) finished. */
    stopped?: boolean
    responseTime?: number
    relevanceScore?: number
    retrievedChunks?: RetrievedChunk[]
    qualityMetrics?: {
      accuracyScore: number
      completenessScore: number
      clarityScore: number
      confidenceScore: number
      finalRating: number
    }
    tokenUsage?: {
      contextTokens: number
      reasoningTokens: number
      responseTokens: number
      totalTokens: number
    }
    reasoning?: {
      initialThoughts: string
      criticalReview: string
      finalRefinement: string
    }
    /** Share 0-1 of answer claims the LLM verifier found supported. */
    groundednessScore?: number
    hallucinationDetected?: boolean
    verifiedClaims?: { total: number; supported: number; unsupportedClaims: string[] }
    /** Output-guardrail findings (redactions, missing citations, hedging). */
    warnings?: string[]
    /** Pictures from the passages the answer used. */
    images?: ImageRef[]
    queryAnalysis?: {
      originalQuery: string
      rewrittenQuery: string
      queryType: string
      complexity: "simple" | "moderate" | "complex"
      requiresHyDE: boolean
      requiresStepBack: boolean
      alternativeQueries: string[]
      hasHypotheticalAnswer: boolean
      hasStepBackQuestion: boolean
      confidence: number
    }
  }
}

export interface Document {
  id: string
  name: string
  content: string
  chunks: string[]
  /** 1-based page each chunk starts on, aligned with `chunks` (PDFs only). */
  chunkPages?: Array<number | null>
  /** 1-based page each chunk ends on (a chunk can span short pages). */
  chunkPageEnds?: Array<number | null>
  /** Nearest heading / sheet name for each chunk, aligned with `chunks` (non-PDF formats). */
  chunkSections?: Array<string | null>
  embeddings: number[][]
  /** AIClient.embeddingSpaceId the embeddings were produced in. */
  embeddingSpace?: string
  uploadedAt: Date
  metadata?: DocumentMetadata
}

export type AIProvider =
  | "huggingface"
    | "openai"
    | "anthropic"
  | "aiml"
    | "groq"
    | "openrouter"
    | "deepinfra"
    | "deepseek"
    | "googleai"
    | "vertex"
    | "mistral"
    | "perplexity"
    | "xai"
  | "alibaba"
  | "minimax"
    | "fireworks"
  | "cerebras"

interface AIConfig {
  provider: AIProvider
  apiKey: string
  model: string
  baseUrl?: string
  /** Applies to answers only; rewriting and fact-checking keep their own values. */
  temperature?: number
  /** Longest answer, in tokens; undefined = the provider default. */
  maxTokens?: number
  /** Embed with another provider than the one that answers; undefined = same provider. */
  embedding?: EmbeddingConfig
}

interface VectorDBConfig {
  provider: "pinecone" | "weaviate" | "local"
  apiKey?: string
  environment?: string
  indexName?: string
  url?: string
  collection?: string
  dimension?: number
}

interface AppError {
  id: string
  type: "error" | "warning" | "info" | "success"
  title: string
  message: string
  timestamp: Date
  dismissed?: boolean
}

interface AppState {
  // Core data
  messages: Message[]
  documents: Document[]

  // Configuration
  aiConfig: AIConfig
  vectorDBConfig: VectorDBConfig

  // UI state
  isProcessing: boolean
  modelStatus: "loading" | "ready" | "error" | "config"
  /** Why the provider could not be reached; set while modelStatus is "error". */
  modelError: string
  activeTab: string
  sidebarOpen: boolean
  sidebarCollapsed: boolean

  // Error handling
  errors: AppError[]

  /** Which steps the question-answering pipeline runs. */
  pipeline: RAGPipelineSettings
  /** Key for picture matching with a cloud provider; never saved. */
  visualApiKey: string
  /** Keep documents and chat history in this browser (IndexedDB) across reloads. */
  rememberSession: boolean

  // Actions
  addMessage: (message: Message) => void
  updateMessage: (id: string, partial: Partial<Message>) => void
  clearMessages: () => void
  addDocument: (document: Document) => void
  replaceDocument: (document: Document) => void
  setVisualApiKey: (key: string) => void
  removeDocument: (id: string) => void
  clearDocuments: () => void
  /** Replace documents and messages with a persisted session (see lib/session-persistence.ts). */
  restoreSession: (session: { documents: Document[]; messages: Message[] }) => void
  setAIConfig: (config: AIConfig) => void
  setVectorDBConfig: (config: VectorDBConfig) => void
  setIsProcessing: (processing: boolean) => void
  setModelStatus: (status: "loading" | "ready" | "error" | "config", error?: string) => void
  setActiveTab: (tab: string) => void
  setSidebarOpen: (open: boolean) => void
  setSidebarCollapsed: (collapsed: boolean) => void
  addError: (error: Omit<AppError, "id" | "timestamp">) => void
  removeError: (id: string) => void
  clearErrors: () => void
  setPipeline: (partial: Partial<RAGPipelineSettings>) => void
  resetPipeline: () => void
  setRememberSession: (remember: boolean) => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      // Initial state
      messages: [],
      documents: [],
      aiConfig: {
        provider: "openai",
        apiKey: "",
        model: "gpt-6-luna",
        baseUrl: "https://api.openai.com/v1",
        temperature: 0.1,
      },
      vectorDBConfig: {
        provider: "local",
        dimension: 1536,
      },
      isProcessing: false,
      modelStatus: "config",
      modelError: "",
      activeTab: "settings",
      sidebarOpen: false,
      sidebarCollapsed: false,
      errors: [],
      pipeline: { ...DEFAULT_PIPELINE_SETTINGS },
      visualApiKey: "",
      rememberSession: true,

      // Actions
      addMessage: (message) =>
        set((state) => ({
          messages: [...state.messages, message],
        })),

      updateMessage: (id, partial) =>
        set((state) => ({
          messages: state.messages.map((m) => (m.id === id ? { ...m, ...partial } : m)),
        })),

      clearMessages: () => set({ messages: [] }),

      addDocument: (document) =>
        set((state) => ({
          documents: [...state.documents, document],
        })),

      replaceDocument: (document) =>
        set((state) => ({
          documents: state.documents.map((doc) => (doc.id === document.id ? document : doc)),
        })),
      setVisualApiKey: (visualApiKey) => set({ visualApiKey }),

      removeDocument: (id) =>
        set((state) => ({
          documents: state.documents.filter((doc) => doc.id !== id),
        })),

      clearDocuments: () => set({ documents: [] }),

      restoreSession: ({ documents, messages }) => set({ documents, messages }),

      setPipeline: (partial) =>
        set((state) => ({ pipeline: sanitizePipelineSettings({ ...state.pipeline, ...partial }) })),
      resetPipeline: () => set({ pipeline: { ...DEFAULT_PIPELINE_SETTINGS } }),
      setRememberSession: (rememberSession) => set({ rememberSession }),

      setAIConfig: (config) => {
        // Validate provider and fallback to openai if invalid
        const validProviders: AIProvider[] = [
          "huggingface", "openai", "anthropic", "aiml", "groq", "openrouter",
          "deepinfra", "deepseek", "googleai", "vertex", "mistral", "perplexity",
          "xai", "alibaba", "minimax", "fireworks", "cerebras"
        ];
        
        if (!validProviders.includes(config.provider)) {
          console.warn(`Invalid provider "${config.provider}", falling back to "openai"`);
          config = {
            ...config,
            provider: "openai",
            model: "gpt-6-luna",
            baseUrl: "https://api.openai.com/v1"
          };
        }
        
        set({ aiConfig: config });
      },
      setVectorDBConfig: (config) => set({ vectorDBConfig: config }),
      setIsProcessing: (processing) => set({ isProcessing: processing }),
      setModelStatus: (modelStatus, modelError = "") => set({ modelStatus, modelError }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),

      addError: (error) => {
        // Random suffix: two toasts in the same millisecond must not share an id,
        // or one auto-dismiss would remove both.
        const id = Date.now().toString() + Math.random().toString(36).slice(2, 8)
        set((state) => ({ errors: [...state.errors, { ...error, id, timestamp: new Date() }] }))
        // Failures linger longer so they can be read; everything auto-dismisses.
        const ttl = error.type === "error" || error.type === "warning" ? 10000 : 5000
        setTimeout(() => set((state) => ({ errors: state.errors.filter((e) => e.id !== id) })), ttl)
      },

      removeError: (id) =>
        set((state) => ({
          errors: state.errors.filter((error) => error.id !== id),
        })),

      clearErrors: () => set({ errors: [] }),
    }),
    {
      name: "quantum-pdf-store",
      partialize: (state) => ({
        aiConfig: {
          ...state.aiConfig,
          apiKey: "",
          ...(state.aiConfig.embedding && { embedding: { ...state.aiConfig.embedding, apiKey: "" } }),
        },
        vectorDBConfig: {
          ...state.vectorDBConfig,
          apiKey: "",
        },
        sidebarCollapsed: state.sidebarCollapsed,
        activeTab: state.activeTab,
        pipeline: state.pipeline,
        rememberSession: state.rememberSession,
      }),
      // Add version and migration logic
      version: 5,
      migrate: (persistedState: unknown, version: number) => {
        if (!persistedState || typeof persistedState !== "object") {
          return persistedState
        }
        const state = persistedState as Record<string, unknown>

        if (version < 4) {
          const aiConfig = state.aiConfig
          if (aiConfig && typeof aiConfig === "object") {
            state.aiConfig = {
              ...(aiConfig as Record<string, unknown>),
              apiKey: "",
            }
          }
        }

        if (version === 0) {
          // Migration from version 0 to 1: fix invalid providers
          if (state.aiConfig && typeof state.aiConfig === "object") {
            const validProviders = [
              "huggingface", "openai", "anthropic", "aiml", "groq", "openrouter",
              "deepinfra", "deepseek", "googleai", "vertex", "mistral", "perplexity",
              "xai", "alibaba", "minimax", "fireworks", "cerebras", "replicate", "anyscale"
            ];

            const aiConfig = state.aiConfig as Record<string, unknown>
            const provider = typeof aiConfig.provider === "string" ? aiConfig.provider : ""

            if (!validProviders.includes(provider)) {
              console.warn(`Migrating invalid provider "${provider}" to "openai"`);
              state.aiConfig = {
                ...aiConfig,
                provider: "openai",
                model: "gpt-6-luna",
                baseUrl: "https://api.openai.com/v1"
              };
            }
          }
        }

        if (version < 3) {
          // Anyscale Endpoints was shut down, and Replicate never had an
          // OpenAI-compatible chat endpoint for this client to call. Anyone
          // persisted onto either would otherwise sit on a provider the app no
          // longer implements. Stale *model* ids are handled separately by
          // MODEL_MIGRATIONS in lib/ai-client.ts, which remaps them in merge() below and again at call time.
          const removedProviders = ["replicate", "anyscale"]
          const aiConfig = state.aiConfig as Record<string, unknown> | undefined
          if (aiConfig && typeof aiConfig === "object") {
            const provider = typeof aiConfig.provider === "string" ? aiConfig.provider : ""
            if (removedProviders.includes(provider)) {
              console.warn(`Provider "${provider}" was removed; migrating to "openai"`)
              state.aiConfig = {
                ...aiConfig,
                provider: "openai",
                model: "gpt-6-luna",
                baseUrl: "https://api.openai.com/v1",
              }
            }
          }
        }

        if (version < 4) {
          const vectorDBConfig = state.vectorDBConfig
          if (vectorDBConfig && typeof vectorDBConfig === "object") {
            state.vectorDBConfig = {
              ...(vectorDBConfig as Record<string, unknown>),
              apiKey: "",
            }
          }
        }

        if (version < 5) {
          // Temperature and max tokens were saved but never sent. The old defaults
          // (0.7 / 1000) would now loosen and truncate answers nobody chose to change.
          const aiConfig = state.aiConfig
          if (aiConfig && typeof aiConfig === "object") {
            const next = { ...(aiConfig as Record<string, unknown>) }
            if (next.temperature === undefined || next.temperature === 0.7) next.temperature = 0.1
            if (next.maxTokens === 1000) delete next.maxTokens
            // Perplexity replaced this address; the old one was saved as the default.
            if (next.provider === "perplexity" && String(next.baseUrl).replace(/\/+$/, "") === "https://api.perplexity.ai/router/v1") {
              next.baseUrl = "https://api.perplexity.ai/orchestrator/v1"
            }
            state.aiConfig = next
          }
          state.pipeline = sanitizePipelineSettings({ fastMode: state.fastMode === true })
          delete state.fastMode
        }
        return state;
      },
      merge: (persisted, current) => {
        const saved = (persisted && typeof persisted === "object" ? persisted : {}) as Partial<AppState>
        const aiConfig = { ...current.aiConfig, ...saved.aiConfig }
        // A retired model is replaced here too, so the screen names the model that will answer.
        aiConfig.model = AIClient.normalizeModelAlias(aiConfig.provider, aiConfig.model)
        return { ...current, ...saved, aiConfig, pipeline: sanitizePipelineSettings(saved.pipeline) }
      },
    },
  ),
)
