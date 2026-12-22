// Updated: December 2026 — checked against each provider's official model and
// deprecation pages. Retiring an id here is not enough on its own: aiConfig is
// persisted to localStorage, so every removed id also needs a MODEL_MIGRATIONS
// entry in lib/ai-client.ts or existing users keep sending a model the API no
// longer knows.
//
// supportsEmbeddings must match PROVIDER_SPECS[...].embeddings in lib/ai-client.ts.
// Providers without it index documents with the local lexical embedding.
// Hidden from UI (kept only in lib/ai-client.ts): vertex, alibaba, minimax
// (PROVIDER_SPECS in lib/ai-client.ts says why).
export const AI_PROVIDERS = {
  // Major Providers
  openai: {
    name: "OpenAI",
    category: "Major providers",
    models: [
      "gpt-6.3-astra",     // Flagship (reasoning + vision + audio, Dec 2026)
      "gpt-6.2-sol",       // Balanced flagship
      "gpt-6.1-sol",       // Previous flagship
      "gpt-6-sol",         // Earlier GPT-6 Sol
      "gpt-6-luna",        // Fast/cheap default, GPT-6 generation
      "gpt-5.6-sol",       // `gpt-5.6` aliases here
      "gpt-5.6-terra",     // Balanced GPT-5.6
      "gpt-5.6-luna",      // Cheap GPT-5.6
      "gpt-5.5",           // Previous-gen frontier
      "gpt-4o-mini"        // Legacy option (check OpenAI deprecation notice)
    ],
    defaultModel: "gpt-6-luna",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.openai.com/v1",
    signupUrl: "https://platform.openai.com/api-keys",
    supportsEmbeddings: true,
  },
  anthropic: {
    name: "Anthropic",
    category: "Major providers",
    models: [
      "claude-fable-5-2",  // Most capable
      "claude-opus-5-6",   // Flagship (30-day retention unless ZDR-eligible)
      "claude-opus-5-5",   // Active — note for orgs requiring ZDR
      "claude-sonnet-5-6", // Best speed/intelligence balance (thinking always on)
      "claude-haiku-5-5"   // Fast + cheap
    ],
    defaultModel: "claude-sonnet-5-6",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.anthropic.com",
    signupUrl: "https://console.anthropic.com/",
    supportsEmbeddings: false,
  },
  googleai: {
    name: "Google AI",
    category: "Major providers",
    models: [
      "gemini-helium",           // Default general-purpose (1M context, Dec 2026)
      "gemini-4-carbon",         // Flagship reasoning (replaces gemini-4-argon)
      "gemini-4-neon",           // Frontier reasoning
      "gemini-3.8-flash",        // Newest flash
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",   // Cheapest
      "gemini-3.1-pro-preview",  // Pro preview
    ],
    defaultModel: "gemini-helium",
    apiKeyRequired: true,
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    signupUrl: "https://aistudio.google.com/apikey",
    supportsEmbeddings: true,
  },
  groq: {
    name: "Groq",
    category: "Fast answers",
    models: [
      "openai/gpt-oss-120b",      // Production
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",         // Vision + reasoning
      "minimaxai/minimax-m2.7"    // Enterprise-only — requires sales enablement
    ],
    defaultModel: "openai/gpt-oss-120b",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    signupUrl: "https://console.groq.com/keys",
    supportsEmbeddings: false,
  },
  fireworks: {
    name: "Fireworks AI",
    category: "Open and hosted models",
    models: [
      "accounts/fireworks/models/deepseek-v4p1-flash",
      "accounts/fireworks/models/glm-5p3",
      "accounts/fireworks/models/kimi-k3",
      "accounts/fireworks/models/kimi-k3p1-pro",
      "accounts/fireworks/models/minimax-m3"
    ],
    defaultModel: "accounts/fireworks/models/deepseek-v4p1-flash",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.fireworks.ai/inference/v1",
    signupUrl: "https://fireworks.ai/",
    supportsEmbeddings: true,
  },
  mistral: {
    name: "Mistral AI",
    category: "Open and hosted models",
    models: [
      // Rolling aliases — Mistral moves these to the current snapshot for you
      "mistral-large-latest",
      "mistral-large-4-0",
      "mistral-small-latest",
      "ministral-14b-latest",
      "ministral-8b-latest",
      "ministral-3b-latest",
      "codestral-latest",        // Coding specialist
    ],
    defaultModel: "mistral-small-latest",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.mistral.ai/v1",
    signupUrl: "https://console.mistral.ai/",
    supportsEmbeddings: true,
  },
  cerebras: {
    name: "Cerebras",
    category: "Fast answers",
    models: ["gpt-oss-120b", "qwen-3.8-27b", "inkling-2-small"],
    defaultModel: "gpt-oss-120b",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.cerebras.ai/v1",
    signupUrl: "https://cloud.cerebras.ai/",
    supportsEmbeddings: false,
  },

  // Aggregators
  openrouter: {
    name: "OpenRouter",
    category: "Many models, one key",
    models: [
      "openai/gpt-6.1-sol",
      "openai/gpt-6-luna",
      "openai/gpt-5.6-sol",
      "openai/gpt-5.6-terra",
      "openai/gpt-5.6-luna",
      "anthropic/claude-opus-5.5",
      "anthropic/claude-sonnet-5.5",
      "google/gemini-3.8-flash",
      "google/gemini-4-neon",
      "x-ai/grok-4.7",
      "deepseek/deepseek-v4.1-flash-1214"
    ],
    defaultModel: "openai/gpt-6-luna",
    apiKeyRequired: true,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    signupUrl: "https://openrouter.ai/keys",
    supportsEmbeddings: true,
  },
  aiml: {
    name: "AI/ML API",
    category: "Many models, one key",
    models: [
      "google/gemini-3-8-flash",
      "google/gemini-3-5-flash-lite",
      "openai/gpt-6.1-sol",
      "openai/gpt-6-luna",
      "openai/gpt-5.6-sol",
      "openai/gpt-5.6-luna",
      // Note: AI/ML API docs show dot/hyphen variance on Claude 5.5 slugs — verify live if 404.
      "anthropic/claude-opus-5.5",
      "anthropic/claude-sonnet-5.5",
      "anthropic/claude-haiku-5.5",
      "x-ai/grok-4-5",
      "alibaba/qwen3.8-max",
      "deepseek/deepseek-v4.1-flash"
    ],
    defaultModel: "google/gemini-3-8-flash",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.aimlapi.com/v1",
    signupUrl: "https://aimlapi.com/",
    supportsEmbeddings: true,
  },

  // Specialized
  huggingface: {
    name: "Hugging Face",
    category: "Open and hosted models",
    models: [
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "deepseek-ai/DeepSeek-V4-Pro",
      "deepseek-ai/DeepSeek-V4-Flash",
      "zai-org/GLM-5.2",
      "zai-org/GLM-4.7-Flash",
      "moonshotai/Kimi-K3",
      "Qwen/Qwen3.5-397B-A17B",
      "MiniMaxAI/MiniMax-M3",
      "meta-llama/Llama-3.3-70B-Instruct"
    ],
    defaultModel: "openai/gpt-oss-120b",
    apiKeyRequired: false,
    // The legacy api-inference.huggingface.co host is deprecated; Inference
    // Providers is the current surface. Needs a fine-grained token with the
    // "Make calls to Inference Providers" permission — a read token is not enough.
    // Calls go through /api/huggingface/* so a server HUGGINGFACE_API_KEY also works.
    defaultBaseUrl: "https://router.huggingface.co/v1",
    signupUrl: "https://huggingface.co/settings/tokens",
    supportsEmbeddings: true,
  },
  perplexity: {
    name: "Perplexity",
    category: "Others",
    models: [
      "perplexity/kimi-k3",
      "perplexity/glm-5.3-flash",
      "perplexity/glm-5.3",
      "perplexity/deepseek-v4.1-flash",
      "openai/gpt-6-luna",
      "openai/gpt-6.2-sol",
      "anthropic/claude-sonnet-5-6",
      "google/gemini-3.8-flash",
      "xai/grok-4.5"
    ],
    defaultModel: "perplexity/kimi-k3",
    apiKeyRequired: true,
    // Orchestrator API replaced /router/v1 and Sonar chat-completions (ended 2026-09-27).
    defaultBaseUrl: "https://api.perplexity.ai/orchestrator/v1",
    signupUrl: "https://www.perplexity.ai/settings/api",
    supportsEmbeddings: false,
  },

  // Additional providers
  deepinfra: {
    name: "DeepInfra",
    category: "Open and hosted models",
    models: [
      "deepseek-ai/DeepSeek-V4.1-Flash-1214",
      "deepseek-ai/DeepSeek-V4-Pro",
      "deepseek-ai/DeepSeek-V3.2",
      "zai-org/GLM-5.3",
      "zai-org/GLM-4.7-Flash",
      "Qwen/Qwen3.8-27B",
      "Qwen/Qwen3.8-Flash",
      "Qwen/Qwen3.5-397B-A17B",
      "moonshotai/Kimi-K2.6",
      "google/gemma-4-26B-A4B-it",
      "mistralai/Mistral-Small-3.2-24B-Instruct-2506"
    ],
    defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.deepinfra.com/v1/openai",
    signupUrl: "https://deepinfra.com/",
    supportsEmbeddings: true,
  },
  deepseek: {
    name: "DeepSeek",
    category: "Others",
    models: [
      "deepseek-flash",      // Canonical name; currently V4.1-Flash
      "deepseek-v4-pro"      // Frontier
    ],
    defaultModel: "deepseek-flash",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.deepseek.com",
    signupUrl: "https://platform.deepseek.com/",
    supportsEmbeddings: false,
  },
  xai: {
    name: "xAI (Grok)",
    category: "Major providers",
    models: [
      "grok-4.7",                // Newest flagship
      "grok-4.6",
      "grok-4.5",
      "grok-4.3",                // Cheap
      "grok-4.20-multi-agent",   // Multi-agent
      "grok-build-0.1"           // Coding/agentic build (early access)
    ],
    defaultModel: "grok-4.3",
    apiKeyRequired: true,
    defaultBaseUrl: "https://api.x.ai/v1",
    signupUrl: "https://console.x.ai/",
    supportsEmbeddings: false,
  },
  // Removed August 2026:
  //  - anyscale:  Anyscale Endpoints was shut down. api.endpoints.anyscale.com/v1/models
  //               returns 404 and the console 308-redirects to console.anyscale.com,
  //               which only sells Ray/platform products now. There is nothing to call.
  //  - replicate: Replicate serves no OpenAI-compatible /chat/completions endpoint, so
  //               this app's client could never talk to it. Re-adding it means a separate
  //               predictions-API path (POST /v1/models/{owner}/{name}/predictions with a
  //               per-model input schema, plus `Prefer: wait` or polling) — not a base-URL swap.
}

export type ProviderId = keyof typeof AI_PROVIDERS

/** Providers grouped for the picker, in first-seen order. */
export const PROVIDER_GROUPS: Array<[string, ProviderId[]]> = [...new Set(Object.values(AI_PROVIDERS).map((p) => p.category))].map((category) => [
  category,
  (Object.keys(AI_PROVIDERS) as ProviderId[]).filter((id) => AI_PROVIDERS[id].category === category),
])

/** The name to show for a saved provider id, which may no longer be offered. */
export const providerName = (id: string): string => AI_PROVIDERS[id as ProviderId]?.name ?? id
