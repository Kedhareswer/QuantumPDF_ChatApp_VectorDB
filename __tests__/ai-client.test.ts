import { afterEach, describe, expect, it, vi } from "vitest"
import { AIClient, generateLexicalEmbedding } from "@/lib/ai-client"

type Call = { url: string; init: RequestInit; body: Record<string, unknown> }

/** Stub fetch with one response per call (the last one repeats). */
function stubFetch(...responses: Array<{ status?: number; json?: unknown; text?: string; sse?: string[] }>) {
  const calls: Call[] = []
  let i = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : {} })
      const r = responses[Math.min(i++, responses.length - 1)]
      if (r.sse) {
        const body = new ReadableStream({
          start(controller) {
            for (const line of r.sse!) controller.enqueue(new TextEncoder().encode(`data: ${line}\n\n`))
            controller.close()
          },
        })
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      }
      return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200 })
    }),
  )
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
  AIClient.clearEmbeddingCache()
})

describe("AIClient request shapes", () => {
  it("sends GPT-5/6 models max_completion_tokens and no temperature", async () => {
    const calls = stubFetch({ json: { choices: [{ message: { content: "hi" } }] } })
    const client = new AIClient({ provider: "openai", apiKey: "k", model: "gpt-6.1-sol" })
    await expect(client.generateText([{ role: "user", content: "x" }], { temperature: 0.1 })).resolves.toBe("hi")
    expect(calls[0].url).toBe("https://api.openai.com/v1/chat/completions")
    expect(calls[0].body.max_completion_tokens).toBeGreaterThan(0)
    expect(calls[0].body).not.toHaveProperty("max_tokens")
    expect(calls[0].body).not.toHaveProperty("temperature")
  })

  it("keeps temperature for non-reasoning OpenAI-compatible models", async () => {
    const calls = stubFetch({ json: { choices: [{ message: { content: "ok" } }] } })
    await new AIClient({ provider: "groq", apiKey: "k", model: "openai/gpt-oss-120b" }).generateText(
      [{ role: "user", content: "x" }],
      { temperature: 0.3 },
    )
    expect(calls[0].url).toBe("https://api.groq.com/openai/v1/chat/completions")
    expect(calls[0].body.temperature).toBe(0.3)
    expect(calls[0].body.max_tokens).toBeGreaterThan(0)
  })

  it("calls Anthropic natively: 2026-10-21 version, browser header, no temperature, server fallback on 5.6/5.2, text blocks only", async () => {
    const calls = stubFetch({
      json: {
        stop_reason: "end_turn",
        content: [
          { type: "thinking", thinking: "" },
          { type: "text", text: "The answer." },
        ],
      },
    })
    const client = new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-6" })
    const text = await client.generateText([
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
    ])
    expect(text).toBe("The answer.")
    const headers = calls[0].init.headers as Record<string, string>
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages")
    expect(headers["anthropic-version"]).toBe("2026-10-21")
    expect(headers["anthropic-beta"]).toBe("server-side-fallback-2026-07-01")
    expect(headers["anthropic-dangerous-direct-browser-access"]).toBe("true")
    expect(calls[0].body).not.toHaveProperty("temperature")
    expect(calls[0].body.fallbacks).toBe("default")
    expect(calls[0].body.system).toBe("sys")
    expect(calls[0].body.messages).toEqual([{ role: "user", content: "q" }])
  })

  it("drops temperature unconditionally on older Anthropic models under 2026-10-21", async () => {
    const calls = stubFetch({ json: { content: [{ type: "text", text: "ok" }] } })
    await new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-3-5-haiku-20241022" }).generateText(
      [{ role: "user", content: "q" }],
      { temperature: 0.4 },
    )
    expect(calls[0].body).not.toHaveProperty("temperature")
  })

  it("surfaces a clear error when Anthropic stops with schema_enforcement_failed", async () => {
    stubFetch({ json: { stop_reason: "schema_enforcement_failed", content: [] } })
    const client = new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-6" })
    await expect(client.generateText([{ role: "user", content: "q" }])).rejects.toThrow(/schema enforcement failed/i)
  })

  it("throws schema_enforcement_failed even when Anthropic returns non-empty partial text", async () => {
    stubFetch({ json: { stop_reason: "schema_enforcement_failed", content: [{ type: "text", text: '{"partial":' }] } })
    const client = new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-6" })
    await expect(client.generateText([{ role: "user", content: "q" }])).rejects.toThrow(/schema enforcement failed/i)
  })

  it("throws schema_enforcement_failed when Anthropic streams a message_delta stop_reason", async () => {
    stubFetch({
      sse: [
        JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "partial" } }),
        JSON.stringify({ type: "message_delta", delta: { stop_reason: "schema_enforcement_failed" } }),
        JSON.stringify({ type: "message_stop" }),
      ],
    })
    const client = new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-6" })
    await expect(
      client.generateTextStream([{ role: "user", content: "q" }], () => {}),
    ).rejects.toThrow(/schema enforcement failed/i)
  })

  it("migrates retired model ids before sending", async () => {
    const calls = stubFetch({ json: { content: [{ type: "text", text: "x" }] } })
    await new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5" }).generateText([
      { role: "user", content: "q" },
    ])
    expect(calls[0].body.model).toBe("claude-sonnet-5-6")
  })

  it("sends Gemini the system prompt as systemInstruction, skips thought parts, and omits temperature on Gemini 3/4/helium", async () => {
    const calls = stubFetch({
      json: { candidates: [{ content: { parts: [{ text: "thinking…", thought: true }, { text: "Answer" }] } }] },
    })
    for (const model of ["gemini-3.5-flash-lite", "gemini-4-carbon", "gemini-helium"]) {
      const client = new AIClient({ provider: "googleai", apiKey: "k", model })
      const text = await client.generateText([
        { role: "system", content: "sys" },
        { role: "user", content: "q" },
      ], { temperature: 0.2 })
      expect(text).toBe("Answer")
    }
    expect(calls[0].url).toContain("/models/gemini-3.5-flash-lite:generateContent")
    expect(calls[0].url).not.toContain("key=") // key goes in a header, not the URL
    expect(calls[0].body.systemInstruction).toEqual({ parts: [{ text: "sys" }] })
    expect((calls[0].body.contents as unknown[]).length).toBe(1)
    for (const call of calls) {
      expect((call.body.generationConfig as Record<string, unknown>)).not.toHaveProperty("temperature")
    }
  })

  it("uses Perplexity Orchestrator endpoint and Cerebras max_completion_tokens", async () => {
    const calls = stubFetch({ json: { choices: [{ message: { content: "ok" } }] } })
    await new AIClient({ provider: "perplexity", apiKey: "k", model: "perplexity/kimi-k3" }).generateText([
      { role: "user", content: "q" },
    ])
    expect(calls[0].url).toBe("https://api.perplexity.ai/orchestrator/v1/chat/completions")

    await new AIClient({ provider: "cerebras", apiKey: "k", model: "inkling-2-small" }).generateText([
      { role: "user", content: "q" },
    ])
    expect(calls[1].body.max_completion_tokens).toBeGreaterThan(0)
    expect(calls[1].body).not.toHaveProperty("max_tokens")
  })

  it("surfaces the provider's error message instead of the status text", async () => {
    stubFetch({ status: 404, json: { error: { message: "The model `nope` does not exist" } } })
    const client = new AIClient({ provider: "openai", apiKey: "k", model: "nope" })
    await expect(client.generateText([{ role: "user", content: "x" }])).rejects.toThrow(/does not exist/)
  })

  it("retries a 429 and then succeeds", async () => {
    vi.useFakeTimers()
    try {
      const calls = stubFetch({ status: 429, json: { error: "slow down" } }, { json: { choices: [{ message: { content: "ok" } }] } })
      const promise = new AIClient({ provider: "mistral", apiKey: "k", model: "mistral-small-latest" }).generateText([
        { role: "user", content: "x" },
      ])
      await vi.runAllTimersAsync()
      await expect(promise).resolves.toBe("ok")
      expect(calls).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("streams OpenAI-compatible deltas and hides inline <think> blocks", async () => {
    stubFetch({
      sse: [
        JSON.stringify({ choices: [{ delta: { content: "<think>plan" } }] }),
        JSON.stringify({ choices: [{ delta: { content: "</think>Hello" } }] }),
        JSON.stringify({ choices: [{ delta: { content: " world" } }] }),
        "[DONE]",
      ],
    })
    let out = ""
    await new AIClient({ provider: "deepseek", apiKey: "k", model: "deepseek-flash" }).generateTextStream(
      [{ role: "user", content: "x" }],
      (c) => (out += c),
    )
    expect(out).toBe("Hello world")
  })
})

describe("AIClient embeddings", () => {
  it("batches remote embeddings in one request and keeps input order", async () => {
    const calls = stubFetch({
      json: {
        data: [
          { index: 1, embedding: [0, 1] },
          { index: 0, embedding: [1, 0] },
        ],
      },
    })
    const client = new AIClient({ provider: "openai", apiKey: "k", model: "gpt-6-luna" })
    const out = await client.generateEmbeddings(["a", "b"])
    expect(calls).toHaveLength(1)
    expect(calls[0].body.model).toBe("text-embedding-3-small")
    expect(calls[0].body.input).toEqual(["a", "b"])
    expect(out).toEqual([
      [1, 0],
      [0, 1],
    ])
  })

  it("enables OpenRouter embeddings and respects Alibaba's 10-row batch cap", async () => {
    const openRouterCalls = stubFetch({ json: { data: [{ index: 0, embedding: [1, 2] }] } })
    const orClient = new AIClient({ provider: "openrouter", apiKey: "k", model: "openai/gpt-6-luna" })
    expect(orClient.usesRemoteEmbeddings).toBe(true)
    await orClient.generateEmbeddings(["hello"])
    expect(openRouterCalls[0].url).toBe("https://openrouter.ai/api/v1/embeddings")
    expect(openRouterCalls[0].body.model).toBe("openai/text-embedding-3-small")

    const calls: Call[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { input: string[] }
        calls.push({ url, init, body })
        return new Response(
          JSON.stringify({ data: body.input.map((_, index) => ({ index, embedding: [index, 1] })) }),
          { status: 200 },
        )
      }),
    )
    const aliClient = new AIClient({ provider: "alibaba", apiKey: "k", model: "qwen4-max" })
    const inputs = Array.from({ length: 12 }, (_, i) => `chunk ${i}`)
    const vectors = await aliClient.generateEmbeddings(inputs)
    expect(vectors).toHaveLength(12)
    expect(calls).toHaveLength(2)
    expect((calls[0].body.input as string[]).length).toBe(10)
    expect((calls[1].body.input as string[]).length).toBe(2)
  })

  it("throws when a remote embeddings API fails instead of returning fake vectors", async () => {
    stubFetch({ status: 401, json: { error: { message: "bad key" } } })
    const client = new AIClient({ provider: "mistral", apiKey: "k", model: "mistral-small-latest" })
    await expect(client.generateEmbedding("hello")).rejects.toThrow(/bad key/)
  })

  it("uses local lexical embeddings, without network calls, for providers with no embeddings API", async () => {
    const calls = stubFetch({ json: {} })
    const client = new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-6" })
    expect(client.usesRemoteEmbeddings).toBe(false)
    const [v] = await client.generateEmbeddings(["quarterly revenue grew"])
    expect(calls).toHaveLength(0)
    expect(v).toEqual(generateLexicalEmbedding("quarterly revenue grew"))
  })

  it("keys the cache by embedding model, so switching models never reuses vectors", () => {
    const a = new AIClient({ provider: "openai", apiKey: "k", model: "gpt-6-luna" })
    const b = new AIClient({ provider: "openai", apiKey: "k", model: "text-embedding-3-large" })
    expect(a.embeddingSpaceId).not.toBe(b.embeddingSpaceId)
  })
})

describe("generateLexicalEmbedding", () => {
  const cos = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0)

  it("is deterministic and unit-length", () => {
    const v = generateLexicalEmbedding("Net revenue increased 12% in 2025")
    expect(v).toEqual(generateLexicalEmbedding("Net revenue increased 12% in 2025"))
    expect(Math.sqrt(cos(v, v))).toBeCloseTo(1, 6)
  })

  it("scores texts that share terms above unrelated ones", () => {
    const q = generateLexicalEmbedding("what was the revenue growth")
    const related = generateLexicalEmbedding("Revenue growth was strong this quarter, driven by subscriptions.")
    const unrelated = generateLexicalEmbedding("The cat sat quietly on the warm windowsill.")
    expect(cos(q, related)).toBeGreaterThan(cos(q, unrelated) + 0.1)
  })
})
