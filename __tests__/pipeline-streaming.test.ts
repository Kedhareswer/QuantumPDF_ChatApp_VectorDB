import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AIClient, ThinkTagFilter } from "@/lib/ai-client"
import { RAGEngine, type QueryEvent } from "@/lib/rag-engine"
import { buildChunks } from "@/lib/advanced-chunking"
import { DEFAULT_PIPELINE_SETTINGS, maxAiCalls, sanitizePipelineSettings } from "@/lib/pipeline-settings"
import { isPrivateAddress } from "@/lib/private-network"
import { joinTextItems } from "@/lib/pdf-document-processor"
import { buildShareUrl, parseSharedSession, readSharedParam } from "@/lib/session-share"
import { useAppStore } from "@/lib/store"
import { batchBySize } from "@/lib/vector-database-client"

const QUESTION = "How long does the product warranty last?"
const ANSWER = "The warranty lasts 24 months [handbook.pdf, p.2]."
const PASS = { claims: [{ claim: "24 months", supported: true }], verdict: "pass" }
const FAIL = { claims: [{ claim: "24 months", supported: false }], verdict: "revise", issues: ["wrong"] }

interface Call { kind: string; stream: boolean; body: Record<string, unknown> }

const sse = (events: string[]) =>
  new Response(events.map((e) => `data: ${e}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } })
const delta = (content: string) => JSON.stringify({ choices: [{ delta: { content } }] })

/** Groq stub: streams answers in pieces when asked to, returns verdicts in order. */
function stubGroq(verdicts: unknown[], answer = ANSWER) {
  const calls: Call[] = []
  let verdict = 0
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.signal?.aborted) throw new DOMException("aborted", "AbortError")
    const body = JSON.parse(String(init.body))
    const system = String(body.messages[0]?.content ?? "")
    const user = String(body.messages.at(-1)?.content ?? "")
    const kind = system.includes("fact-checker") ? "verify" : /<draft|revis/i.test(user) && !user.includes("Reply with OK") ? "refine" : user.includes("<sources>") ? "answer" : "other"
    calls.push({ kind, stream: body.stream === true, body })
    const content = kind === "verify"
      ? JSON.stringify(verdicts[Math.min(verdict++, verdicts.length - 1)])
      : kind === "refine" ? "Refined: 24 months [handbook.pdf, p.2]." : kind === "answer" ? answer : "OK"
    if (body.stream) return sse([...content.match(/[\s\S]{1,7}/g)!.map(delta), "[DONE]"])
    return Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] })
  }))
  return calls
}

async function engine() {
  const e = new RAGEngine()
  await e.initialize({ provider: "groq", apiKey: "k", model: "openai/gpt-oss-120b" })
  await e.addDocument({
    id: "d1", name: "handbook.pdf", content: "",
    chunks: ["The product warranty lasts 24 months from the date of purchase and covers manufacturing defects."],
    chunkPages: [2], embeddings: [], uploadedAt: new Date(),
  })
  return e
}

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("streamed answers", () => {
  it("emits phases in order and tokens that add up to the draft", async () => {
    const calls = stubGroq([PASS])
    const e = await engine()
    const events: QueryEvent[] = []
    const res = await e.query(QUESTION, { onEvent: (event) => events.push(event) })
    const text = events.flatMap((x) => (x.type === "token" ? [x.delta] : []))
    expect(text.length).toBeGreaterThan(2)
    expect(text.join("")).toBe(ANSWER)
    expect(res.answer).toContain("24 months")
    const phases = events.flatMap((x) => (x.type === "phase" ? [x.phase] : []))
    expect(phases.indexOf("retrieval")).toBeLessThan(phases.indexOf("draft"))
    expect(phases.indexOf("draft")).toBeLessThan(phases.indexOf("verify"))
    expect(phases.at(-1)).toBe("guardrails_out")
    expect(calls.find((c) => c.kind === "answer")?.stream).toBe(true)
  })

  it("does not stream when streaming is off", async () => {
    const calls = stubGroq([PASS])
    const e = await engine()
    const events: QueryEvent[] = []
    await e.query(QUESTION, { settings: { streamingEnabled: false }, onEvent: (event) => events.push(event) })
    expect(events.some((x) => x.type === "token")).toBe(false)
    expect(calls.find((c) => c.kind === "answer")?.stream).toBe(false)
  })

  it("replaces the shown draft when the fact check rewrites it", async () => {
    stubGroq([FAIL, PASS])
    const e = await engine()
    const events: QueryEvent[] = []
    const res = await e.query(QUESTION, { onEvent: (event) => events.push(event) })
    expect(events.some((x) => x.type === "replace" && x.reason === "revision" && x.content.includes("Refined"))).toBe(true)
    expect(res.answer).toContain("Refined")
  })

  it("rejects with AbortError when stopped, instead of answering", async () => {
    stubGroq([PASS])
    const e = await engine()
    const controller = new AbortController()
    const run = e.query(QUESTION, {
      signal: controller.signal,
      onEvent: (event) => event.type === "token" && controller.abort(),
    })
    await expect(run).rejects.toMatchObject({ name: "AbortError" })
  })
})

describe("pipeline settings", () => {
  it("skips the fact check but keeps the answer when it is off", async () => {
    const calls = stubGroq([FAIL])
    const e = await engine()
    calls.length = 0
    const res = await e.query(QUESTION, { settings: { factCheckEnabled: false } })
    expect(calls.some((c) => c.kind === "verify")).toBe(false)
    expect(res.answer).toContain("24 months")
  })

  it("checks but never rewrites with zero revisions", async () => {
    const calls = stubGroq([FAIL])
    const e = await engine()
    calls.length = 0
    const res = await e.query(QUESTION, { settings: { maxRevisions: 0 } })
    expect(calls.filter((c) => c.kind === "verify")).toHaveLength(1)
    expect(calls.some((c) => c.kind === "refine")).toBe(false)
    expect(res.hallucinationDetected).toBe(true)
  })

  it("sends the chosen temperature and length with the answer only", async () => {
    const calls = stubGroq([PASS])
    const e = await engine()
    calls.length = 0
    await e.query(QUESTION, { generation: { temperature: 0.6, maxTokens: 3000 }, settings: { fastMode: true } })
    const answer = calls.find((c) => c.kind === "answer")!.body
    expect(answer.max_tokens ?? answer.max_completion_tokens).toBe(3000)
  })

  it("does not reuse an answer made with other settings", async () => {
    const calls = stubGroq([PASS])
    const e = await engine()
    await e.query(QUESTION, { settings: { factCheckEnabled: false } })
    calls.length = 0
    await e.query(QUESTION)
    expect(calls.some((c) => c.kind === "answer")).toBe(true)
  })

  it("repairs invalid stored settings", () => {
    const s = sanitizePipelineSettings({ topK: 999, chunkSize: 400, chunkOverlap: 900, maxRevisions: 7, ocrLanguage: "../x", hydeEnabled: "yes" })
    expect(s).toMatchObject({ topK: 30, chunkSize: 400, chunkOverlap: 200, maxRevisions: 1, ocrLanguage: "eng", hydeEnabled: true })
    expect(sanitizePipelineSettings(null)).toEqual(DEFAULT_PIPELINE_SETTINGS)
    expect(maxAiCalls(sanitizePipelineSettings({ fastMode: true }))).toBe(1)
  })

  it("moves a saved Perplexity address to its replacement, and only the old default", () => {
    const { migrate } = (useAppStore as unknown as { persist: { getOptions(): { migrate(s: unknown, v: number): { aiConfig: { baseUrl: string } } } } }).persist.getOptions()
    const moved = (baseUrl: string) => migrate({ aiConfig: { provider: "perplexity", baseUrl } }, 4).aiConfig.baseUrl
    expect(moved("https://api.perplexity.ai/router/v1/")).toBe("https://api.perplexity.ai/orchestrator/v1")
    expect(moved("https://proxy.example/v1")).toBe("https://proxy.example/v1")
  })

  it("migrates version 4 storage: unused old defaults go, fast mode stays", () => {
    const persist = (useAppStore as unknown as { persist: { getOptions(): { migrate(s: unknown, v: number): Record<string, never> } } }).persist
    const next = persist.getOptions().migrate(
      { aiConfig: { provider: "groq", model: "m", apiKey: "", temperature: 0.7, maxTokens: 1000 }, fastMode: true }, 4,
    ) as unknown as { aiConfig: Record<string, unknown>; pipeline: { fastMode: boolean } }
    expect(next.aiConfig.temperature).toBe(0.1)
    expect(next.aiConfig.maxTokens).toBeUndefined()
    expect(next.pipeline.fastMode).toBe(true)
  })

  it("never writes the embedding key to storage", () => {
    const persist = (useAppStore as unknown as { persist: { getOptions(): { partialize(s: unknown): unknown } } }).persist
    const state = useAppStore.getState()
    const saved = JSON.stringify(persist.getOptions().partialize({
      ...state, aiConfig: { ...state.aiConfig, embedding: { provider: "openai", apiKey: "test-embed-key" } },
    }))
    expect(saved).not.toContain("test-embed-key")
  })

  it("applies the chosen chunk size", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} talks about topic ${i}.`).join(" ")
    const small = buildChunks(text, "a.txt", "d", undefined, { size: { maxChunkSize: 300, overlap: 30 } })
    expect(small.chunks.length).toBeGreaterThan(buildChunks(text, "a.txt", "d").chunks.length)
  })
})

describe("AI client streaming", () => {
  it.each([["<think>secret</think>\n\nHello <b>you"], ["No thoughts, 1 < 2"]])("hides thoughts at every split point: %s", (text) => {
    const expected = text.replace(/<think>[\s\S]*?<\/think>\s*/, "")
    for (let i = 0; i <= text.length; i++) {
      for (let j = i; j <= text.length; j++) {
        const f = new ThinkTagFilter()
        expect(f.push(text.slice(0, i)) + f.push(text.slice(i, j)) + f.push(text.slice(j)) + f.flush()).toBe(expected)
      }
    }
  })

  it("streams Gemini over SSE without its thoughts", async () => {
    const part = (p: object) => JSON.stringify({ candidates: [{ content: { parts: [p] } }] })
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => sse([part({ text: "hmm", thought: true }), part({ text: "Hel" }), part({ text: "lo" })]))
    vi.stubGlobal("fetch", fetchMock)
    const out: string[] = []
    await new AIClient({ provider: "googleai", apiKey: "k", model: "gemini-x" }).generateTextStream([{ role: "user", content: "hi" }], (t) => out.push(t))
    expect(out).toEqual(["Hel", "lo"])
    expect(fetchMock.mock.calls[0][0]).toContain(":streamGenerateContent?alt=sse")
  })

  it("embeds with the separate provider and keeps its space apart", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      urls.push(url)
      const { input } = JSON.parse(String(init.body))
      return Response.json({ data: [input].flat().map((_: string, index: number) => ({ index, embedding: [1, 0, 0] })) })
    }))
    const client = new AIClient({ provider: "groq", apiKey: "chat", model: "m", embedding: { provider: "openai", apiKey: "embed", model: "text-embedding-3-small" } })
    expect(client.usesRemoteEmbeddings).toBe(true)
    expect(client.embeddingSpaceId).toContain("text-embedding-3-small")
    await client.generateEmbeddings(["a"])
    expect(urls).toEqual(["https://api.openai.com/v1/embeddings"])
    expect(new AIClient({ provider: "openai", apiKey: "k", model: "m", embedding: { provider: "local" } }).usesRemoteEmbeddings).toBe(false)
  })
})

describe("share links, uploads and network guard", () => {
  it("keeps shared chats in the URL fragment and still opens old links", () => {
    const url = new URL(buildShareUrl("https://x.test", { messages: [{ id: "1", role: "user", content: "hello", timestamp: new Date().toISOString() }] } as unknown as Parameters<typeof buildShareUrl>[1]))
    expect(url.search).toBe("")
    const parsed = parseSharedSession(readSharedParam(url)!, () => "id")
    expect(parsed.ok && parsed.messages[0].content).toBe("hello")
    expect(readSharedParam({ hash: "", search: "?session=old" })).toBe("old")
    expect(readSharedParam({ hash: "", search: "" })).toBeNull()
  })

  it("keeps line breaks when reading a PDF in the browser", () => {
    expect(joinTextItems([{ str: "One", hasEOL: true }, { str: "two " }, { str: "three" }, {}])).toBe("One\ntwo three")
  })

  it("splits vector uploads below the request limit without losing any", () => {
    const docs = Array.from({ length: 300 }, (_, i) => ({ id: String(i), content: "x", embedding: new Array(3072).fill(0.1), metadata: { source: "s", chunkIndex: i, documentId: "d", timestamp: new Date() } }))
    const batches = batchBySize(docs)
    expect(batches.flat()).toHaveLength(300)
    for (const batch of batches) expect(JSON.stringify(batch).length).toBeLessThan(4 * 1024 * 1024)
  })

  it.each([["127.0.0.1", true], ["10.1.2.3", true], ["169.254.169.254", true], ["::1", true], ["::ffff:192.168.0.1", true], ["fd00::1", true], ["8.8.8.8", false], ["2606:4700::1111", false]])("classifies %s", (ip, isPrivate) => {
    expect(isPrivateAddress(ip)).toBe(isPrivate)
  })
})
