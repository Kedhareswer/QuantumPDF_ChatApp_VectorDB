import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAppStore } from "@/lib/store"
import { getTelemetry } from "@/lib/telemetry"
import { RAGEngine } from "@/lib/rag-engine"
import { resetQueryProcessor } from "@/lib/query-processor"
import { AIClient } from "@/lib/ai-client"
import {
  MAX_SHARED_MESSAGES,
  MAX_SHARED_PAYLOAD_CHARS,
  encodeSharedSession,
  parseSharedSession,
  toValidDate,
} from "@/lib/session-share"
import { escapeHtml } from "@/components/quick-actions"
import { buildSafeZipEntryNames } from "@/components/document-library"

vi.mock("@/components/ui/dropdown-menu", async () => {
  const React = await import("react")
  return {
    DropdownMenu: ({ children }: { children: React.ReactNode }) => React.createElement("div", null, children),
    DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => React.createElement("div", null, children),
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) => React.createElement("div", null, children),
    DropdownMenuLabel: ({ children }: { children: React.ReactNode }) => React.createElement("div", null, children),
    DropdownMenuSeparator: () => React.createElement("hr"),
    DropdownMenuItem: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) =>
      React.createElement("button", { type: "button", onClick }, children),
  }
})

describe("M1 security & core regression fixes", () => {
  beforeEach(() => {
    localStorage.clear()
    getTelemetry().reset()
    resetQueryProcessor()
    AIClient.clearEmbeddingCache()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("does not persist vectorDBConfig.apiKey to localStorage and migrates old v3 keys away", () => {
    useAppStore.getState().setVectorDBConfig({
      provider: "pinecone",
      apiKey: "pcsk_secret_should_not_persist",
      indexName: "my-index",
      dimension: 1536,
    })

    const raw = localStorage.getItem("quantum-pdf-store")
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw!) as { state: { vectorDBConfig: { apiKey: string; indexName: string } } }
    expect(parsed.state.vectorDBConfig.apiKey).toBe("")
    expect(parsed.state.vectorDBConfig.indexName).toBe("my-index")

    const persistApi = useAppStore.persist
    const migrate = persistApi.getOptions().migrate
    expect(migrate).toBeTypeOf("function")
    const migrated = migrate!(
      {
        aiConfig: { provider: "openai", model: "gpt-6-luna", apiKey: "legacy-ai-secret" },
        vectorDBConfig: { provider: "pinecone", apiKey: "old-secret" },
      },
      3,
    ) as { aiConfig: { apiKey: string }; vectorDBConfig: { apiKey: string } }
    expect(migrated.vectorDBConfig.apiKey).toBe("")
    expect(migrated.aiConfig.apiKey).toBe("")
  })

  it("defaults OpenAI model to gpt-6-luna on invalid provider fallback", () => {
    useAppStore.getState().setAIConfig({
      provider: "nonexistent" as never,
      apiKey: "k",
      model: "x",
    })
    expect(useAppStore.getState().aiConfig.provider).toBe("openai")
    expect(useAppStore.getState().aiConfig.model).toBe("gpt-6-luna")
  })

  it("tracks telemetry cache hits/misses without infinite recursion or double counting", () => {
    const telemetry = getTelemetry()
    telemetry.trackCacheHit("queries")
    telemetry.trackCacheHit("queries")
    telemetry.trackCacheMiss("queries")

    const metrics = telemetry.getMetrics()
    expect(metrics.cache.queries.hits).toBe(2)
    expect(metrics.cache.queries.misses).toBe(1)
    expect(metrics.cache.queries.hitRate).toBeCloseTo(2 / 3, 5)
  })

  it("keeps distinct same-page chunks during diversity dedup using documentId + chunkIndex", () => {
    const engine = new RAGEngine() as unknown as {
      applyCrossDocumentDiversity: <T extends { documentId: string; documentName: string; source: string; chunkIndex?: number }>(
        chunks: T[],
        topK: number,
        isMultiDoc: boolean,
      ) => T[]
    }
    const chunks = [
      { documentId: "docA", documentName: "A.pdf", source: "A.pdf · p.1", chunkIndex: 0 },
      { documentId: "docA", documentName: "A.pdf", source: "A.pdf · p.1", chunkIndex: 1 },
      { documentId: "docB", documentName: "B.pdf", source: "B.pdf · p.1", chunkIndex: 0 },
      { documentId: "docB", documentName: "B.pdf", source: "B.pdf · p.1", chunkIndex: 1 },
      { documentId: "docA", documentName: "A.pdf", source: "A.pdf · p.2", chunkIndex: 2 },
    ]
    const selected = engine.applyCrossDocumentDiversity(chunks, 4, true)
    expect(selected).toHaveLength(4)
    const keys = new Set(selected.map((c) => `${c.documentId}-${c.chunkIndex}`))
    expect(keys.size).toBe(4)
  })

  it("round-trips shared sessions with base64url, caps size/count, and sanitizes invalid timestamps", () => {
    const encoded = encodeSharedSession({
      messages: [
        { id: "m1", role: "user", content: "日本語 >>> café 🚀", timestamp: "2026-12-22T10:00:00.000Z" },
        { id: "m2", role: "assistant", content: "Answer", timestamp: "not-a-valid-date", sources: ["doc.pdf"] },
      ],
    })
    expect(encoded).not.toMatch(/[+/=]/)

    const parsed = parseSharedSession(encoded, () => "gen-id")
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.messages).toHaveLength(2)
      expect(parsed.messages[0].content).toBe("日本語 >>> café 🚀")
      expect(Number.isNaN(parsed.messages[1].timestamp.getTime())).toBe(false)
      expect(() => parsed.messages[1].timestamp.toISOString()).not.toThrow()
    }

    // Legacy standard base64 where '+' was decoded to space by URLSearchParams still works
    const legacy = btoa(unescape(encodeURIComponent(JSON.stringify({ messages: [{ role: "user", content: ">>>" }] })))).replace(/\+/g, " ")
    const legacyParsed = parseSharedSession(legacy, () => "legacy-id")
    expect(legacyParsed.ok).toBe(true)

    // Oversized payload rejected on both encode and decode
    expect(() =>
      encodeSharedSession({
        messages: [{ role: "user", content: "x".repeat(MAX_SHARED_PAYLOAD_CHARS) }],
      }),
    ).toThrow(/size limit/i)
    expect(parseSharedSession("a".repeat(MAX_SHARED_PAYLOAD_CHARS + 1), () => "id").ok).toBe(false)

    // Message count capped cleanly at MAX_SHARED_MESSAGES
    const many = Array.from({ length: MAX_SHARED_MESSAGES + 25 }, (_, i) => ({
      role: "user",
      content: `m${i}`,
    }))
    const cappedEncoded = encodeSharedSession({ messages: many })
    const cappedParsed = parseSharedSession(cappedEncoded, () => "id")
    expect(cappedParsed.ok).toBe(true)
    if (cappedParsed.ok) {
      expect(cappedParsed.messages).toHaveLength(MAX_SHARED_MESSAGES)
    }
  })

  it("coerces non-strings in escapeHtml and handles invalid dates in toValidDate", () => {
    expect(escapeHtml(123)).toBe("123")
    expect(escapeHtml(null)).toBe("")
    expect(escapeHtml('<script>"x\'&')).toBe("&lt;script&gt;&quot;x&#39;&amp;")
    expect(toValidDate("bad-date").toISOString()).toBe("1970-01-01T00:00:00.000Z")
    expect(toValidDate(new Date("invalid")).toISOString()).toBe("1970-01-01T00:00:00.000Z")
    expect(toValidDate("2026-12-22T00:00:00.000Z").toISOString()).toBe("2026-12-22T00:00:00.000Z")
  })

  it("sanitizes path traversal and deduplicates colliding ZIP entry names", () => {
    const names = buildSafeZipEntryNames([
      { name: "report.pdf" },
      { name: "report.docx" },
      { name: "Report.pdf" },
      { name: "../../evil.pdf" },
      { name: "C:\\Users\\alice\\secret.pdf" },
      { name: "../../../" },
      { name: "日本語_レポート_🚀.pdf" },
      { name: "bad\x00name.txt" },
    ])
    expect(names).toEqual([
      "report_extracted.txt",
      "report_2_extracted.txt",
      "Report_3_extracted.txt",
      "evil_extracted.txt",
      "secret_extracted.txt",
      "document_extracted.txt",
      "日本語_レポート_🚀_extracted.txt",
      "badname_extracted.txt",
    ])
    expect(names.every((n) => !n.includes("/") && !n.includes("\\"))).toBe(true)
  })

  it("prevents RAG cache poisoning across fastMode history, showThinking, and metadata filters, and validates resolvedQuestion", async () => {
    const answerCalls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          system?: string
          messages?: Array<{ role: string; content: string }>
        }
        const sys = body.system ?? body.messages?.[0]?.content ?? ""
        const user = body.messages?.map((m) => m.content).join("\n") ?? ""
        let content = ""
        if (sys.includes("conversation context resolver")) {
          content = user.includes("INJECT_TRIGGER") ? "RESOLVED: x" : "RESOLVED: What does Plan Beta cost?"
        } else if (sys.includes("fact-checker")) {
          content = JSON.stringify({ claims: [], needsRevision: false })
        } else if (sys.includes("query optimization")) {
          content = JSON.stringify({ rewritten: user, alternatives: [] })
        } else {
          answerCalls.push(user)
          content = user.includes("Plan Alpha")
            ? "Plan Alpha costs $10/month [alice.pdf]."
            : "Plan Beta costs $20/month [bob.pdf]."
        }
        return new Response(
          JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: content }] }),
          { status: 200 },
        )
      }),
    )

    const engine = new RAGEngine()
    await engine.initialize({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-6" })
    const embedClient = new AIClient({ provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-6" })
    const vecAlice = await embedClient.generateEmbedding("Plan Alpha costs $10/month")
    const vecBob = await embedClient.generateEmbedding("Plan Beta costs $20/month")
    await engine.addDocument({
      id: "doc-alice",
      name: "alice.pdf",
      content: "Plan Alpha costs $10/month",
      chunks: ["Plan Alpha costs $10/month"],
      embeddings: [vecAlice],
      uploadedAt: new Date("2026-12-01T00:00:00.000Z"),
      metadata: { author: "Alice", tags: ["pricing"] },
    })
    await engine.addDocument({
      id: "doc-bob",
      name: "bob.pdf",
      content: "Plan Beta costs $20/month",
      chunks: ["Plan Beta costs $20/month"],
      embeddings: [vecBob],
      uploadedAt: new Date("2026-12-10T00:00:00.000Z"),
      metadata: { author: "Bob", tags: ["enterprise"] },
    })

    // Reset counter after initialize() health check call
    answerCalls.length = 0

    // 1. fastMode + different conversationHistory must NOT reuse Plan Alpha's answer
    await engine.query("What does it cost?", {
      fastMode: true,
      conversationHistory: [{ role: "user", content: "Tell me about Plan Alpha" }],
    })
    await engine.query("What does it cost?", {
      fastMode: true,
      conversationHistory: [{ role: "user", content: "Tell me about Plan Beta" }],
    })
    expect(answerCalls.length).toBeGreaterThanOrEqual(2)

    // 2. showThinking: true must NOT poison showThinking: false (must trigger a cache MISS)
    const callsBeforeThinkToggle = answerCalls.length
    await engine.query("What does Plan Alpha cost?", { fastMode: true, showThinking: true })
    expect(answerCalls.length).toBe(callsBeforeThinkToggle + 1)
    await engine.query("What does Plan Alpha cost?", { fastMode: true, showThinking: false })
    expect(answerCalls.length).toBe(callsBeforeThinkToggle + 2)

    // 3. Metadata filters (authors / tags / dateRange) must NOT cross-contaminate cache
    const aliceRes = await engine.query("What are the costs?", { fastMode: true, filters: { authors: ["Alice"] } })
    const bobRes = await engine.query("What are the costs?", { fastMode: true, filters: { authors: ["Bob"] } })
    expect(aliceRes.sources.some((s) => s.includes("alice.pdf"))).toBe(true)
    expect(bobRes.sources.some((s) => s.includes("bob.pdf"))).toBe(true)
    expect(bobRes.sources.every((s) => !s.includes("alice.pdf"))).toBe(true)

    const pricingTagRes = await engine.query("Plan details", { fastMode: true, filters: { tags: ["pricing"] } })
    const enterpriseTagRes = await engine.query("Plan details", { fastMode: true, filters: { tags: ["enterprise"] } })
    expect(pricingTagRes.sources.some((s) => s.includes("alice.pdf"))).toBe(true)
    expect(enterpriseTagRes.sources.some((s) => s.includes("bob.pdf"))).toBe(true)

    const earlyDateRes = await engine.query("Monthly plan", {
      fastMode: true,
      filters: { dateRange: { start: new Date("2026-11-30T00:00:00.000Z"), end: new Date("2026-12-05T00:00:00.000Z") } },
    })
    const lateDateRes = await engine.query("Monthly plan", {
      fastMode: true,
      filters: { dateRange: { start: new Date("2026-12-06T00:00:00.000Z"), end: new Date("2026-12-15T00:00:00.000Z") } },
    })
    expect(earlyDateRes.sources.some((s) => s.includes("alice.pdf"))).toBe(true)
    expect(lateDateRes.sources.some((s) => s.includes("bob.pdf"))).toBe(true)

    // 4. resolvedQuestion must pass through Guardrails.validateQueryInput()
    const callsBeforeBlocked = answerCalls.length
    const blocked = await engine.query("What is it?", {
      fastMode: false,
      conversationHistory: [{ role: "user", content: "INJECT_TRIGGER" }],
    })
    expect(blocked.answer).toContain("Invalid input:")
    expect(answerCalls.length).toBe(callsBeforeBlocked)
  })

  it("handles QuickActions exports safely with non-string sources, invalid timestamps, and blocked/allowed popups", async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const { createElement } = await import("react")
    const { createRoot } = await import("react-dom/client")
    const { act } = await import("react")
    const { QuickActions } = await import("@/components/quick-actions")

    // Seed store with string timestamp, invalid Date, and non-string source
    useAppStore.setState({
      messages: [
        {
          id: "u1",
          role: "user",
          content: "hello <script>alert(1)</script>",
          timestamp: "not-a-date" as unknown as Date,
        },
        {
          id: "a1",
          role: "assistant",
          content: "reply",
          timestamp: "2026-12-22T10:00:00.000Z" as unknown as Date,
          sources: [42 as unknown as string, "doc.pdf"],
        },
      ],
      documents: [
        {
          id: "d1",
          name: "doc.pdf",
          content: "body",
          chunks: ["body"],
          embeddings: [[1, 0]],
          uploadedAt: "invalid" as unknown as Date,
        },
      ],
    })

    // Mock URL.createObjectURL/revokeObjectURL for JSON download
    let capturedBlob: Blob | null = null
    const createObjectURL = vi.fn((b: Blob) => {
      capturedBlob = b
      return "blob:test"
    })
    const revokeObjectURL = vi.fn()
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }))
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})

    const container = document.createElement("div")
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(createElement(QuickActions, { onClearChat: () => {}, onNewSession: () => {} }))
    })

    const clickItem = async (label: string) => {
      const btn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes(label))
      expect(btn).toBeTruthy()
      await act(async () => {
        btn!.click()
      })
    }

    // 1. JSON export succeeds even with invalid/string timestamps and non-string sources
    await clickItem("JSON Data")
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(capturedBlob).not.toBeNull()
    const jsonText = await capturedBlob!.text()
    const parsedJson = JSON.parse(jsonText) as { chatSession: { messages: Array<{ timestamp: string }> } }
    expect(parsedJson.chatSession.messages[0].timestamp).toBe("1970-01-01T00:00:00.000Z")

    // 2. PDF export handles blocked popup (window.open returns null) without throwing
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null)
    await clickItem("PDF (Print)")
    expect(openSpy).toHaveBeenCalledTimes(1)

    // 3. PDF export clears opener, escapes HTML, and handles non-string source + invalid timestamp
    const written: string[] = []
    const fakeWin = {
      opener: window as unknown,
      closed: false,
      document: {
        write: vi.fn((html: string) => written.push(html)),
        close: vi.fn(),
      },
      focus: vi.fn(),
      print: vi.fn(),
      close: vi.fn(),
    }
    openSpy.mockReturnValue(fakeWin as unknown as Window)
    await clickItem("PDF (Print)")
    expect(fakeWin.opener).toBeNull()
    expect(written).toHaveLength(1)
    expect(written[0]).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(written[0]).toContain("<li>42</li>")
    expect(written[0]).not.toContain("<script>alert(1)</script>")

    await act(async () => {
      root.unmount()
    })
    container.remove()
  })
})
