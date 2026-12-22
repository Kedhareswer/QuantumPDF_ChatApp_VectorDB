import { afterEach, describe, expect, it, vi } from "vitest"
import { AIProviderError, type ChatMessage, type ContentPart } from "@/lib/ai-client"
import { findCaptions, isUsefulSize, readOoxmlPictures, toRgba } from "@/lib/image-extractor"
import { ImageLibrary, type ImageBackend, type LibraryImage } from "@/lib/image-library"
import { DEFAULT_PIPELINE_SETTINGS, sanitizePipelineSettings } from "@/lib/pipeline-settings"
import { RAGEngine, type Document } from "@/lib/rag-engine"
import { createVisualEmbedder, type VisualEmbedder } from "@/lib/visual-embed"
import type { ExtractedImage } from "@/types/multimodal-types"

const picture = (extra: Partial<ExtractedImage> = {}): ExtractedImage => ({
  id: "x", documentId: "d", dataUrl: "data:image/jpeg;base64,AQID", mimeType: "image/jpeg", width: 200, height: 200, extractedAt: new Date(), ...extra,
})

function memoryBackend() {
  const stored = new Map<string, LibraryImage>()
  const backend: ImageBackend = {
    all: async () => [...stored.values()],
    put: async (image) => void stored.set(image.id, image),
    remove: async (ids) => ids.forEach((id) => stored.delete(id)),
  }
  return { stored, backend }
}

const embedder = (vector: number[]): VisualEmbedder => ({
  space: "test:2", minScore: 0.5,
  embedText: async () => Float32Array.from(vector),
  embedImage: async () => Float32Array.from(vector),
})

afterEach(() => vi.unstubAllGlobals())

describe("reading pictures from files", () => {
  it("expands every PDF pixel layout to RGBA", () => {
    expect([...toRgba({ width: 1, height: 1, kind: 2, data: new Uint8Array([1, 2, 3]) })!]).toEqual([1, 2, 3, 255])
    expect([...toRgba({ width: 1, height: 1, kind: 3, data: new Uint8Array([1, 2, 3, 4]) })!]).toEqual([1, 2, 3, 4])
    // One bit per pixel, each row padded to a byte: 10 / 01.
    const mono = toRgba({ width: 2, height: 2, kind: 1, data: new Uint8Array([0b10000000, 0b01000000]) })!
    expect([mono[0], mono[4], mono[8], mono[12]]).toEqual([255, 0, 0, 255])
    expect(toRgba({ width: 1, height: 1, kind: 9, data: new Uint8Array(4) })).toBeNull()
  })

  it("skips icons and rules", () => {
    expect(isUsefulSize(400, 300)).toBe(true)
    expect(isUsefulSize(32, 32)).toBe(false)
    expect(isUsefulSize(2000, 100)).toBe(false)
  })

  it("finds captions but not sentences that mention a figure", () => {
    expect(findCaptions("Intro\nFigure 3: Revenue by region\nAs Figure 3 shows, it grew.\nChart 1.2 Costs")).toEqual([
      "Figure 3: Revenue by region", "Chart 1.2 Costs",
    ])
  })

  it("joins slide pictures with their alt text", () => {
    const rels = '<Relationships><Relationship Id="rId2" Target="../media/image1.png"/><Relationship Target="slide2.xml" Id="rId3"/></Relationships>'
    const xml = '<p:pic><p:nvPicPr><p:cNvPr id="4" name="P" descr="Sales &amp; costs"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill></p:pic>'
    expect([...readOoxmlPictures(xml, rels)]).toEqual([["image1.png", "Sales & costs"]])
  })
})

describe("image library", () => {
  it("saves, restores, drops orphans and follows the remember switch", async () => {
    const { stored, backend } = memoryBackend()
    const library = new ImageLibrary(backend)
    await library.add({ id: "a", name: "a.pdf" }, [picture({ pageNumber: 2 })])
    await library.add({ id: "b", name: "b.pdf" }, [picture()])
    expect(stored.size).toBe(2)

    const next = new ImageLibrary(backend)
    await next.restore(["a"])
    expect(next.getSnapshot().map((i) => [i.id, i.label])).toEqual([["a-image-0", "Picture on page 2"]])
    expect([...stored.keys()]).toEqual(["a-image-0"])

    await next.setPersistence(false)
    expect(stored.size).toBe(0)
    await next.add({ id: "c", name: "c.pdf" }, [picture()])
    expect(stored.size).toBe(0)
    await next.setPersistence(true)
    expect(stored.size).toBe(2)
    await next.removeDocument("a")
    expect([...stored.keys()]).toEqual(["c-image-0"])
  })

  it("keeps working when the browser refuses to store a picture", async () => {
    const library = new ImageLibrary({ all: async () => [], put: async () => { throw new Error("QuotaExceededError") }, remove: async () => {} })
    await library.add({ id: "a", name: "a.pdf" }, [picture()])
    expect(library.getSnapshot()).toHaveLength(1)
  })

  it("only compares vectors from the same model, and respects the document filter", async () => {
    const library = new ImageLibrary(null)
    await library.add({ id: "a", name: "a.pdf" }, [picture(), picture()])
    await library.update("a-image-0", { vectors: { "test:2": Float32Array.from([1, 0]) } })
    await library.update("a-image-1", { vectors: { "other:2": Float32Array.from([1, 0]) } })
    library.setEmbedder(embedder([1, 0]))
    expect((await library.search("q")).map((hit) => hit.imageId)).toEqual(["a-image-0"])
    expect(await library.search("q", ["elsewhere"])).toEqual([])
    library.setEmbedder(embedder([0, 1]))
    expect(await library.search("q")).toEqual([])
    library.setEmbedder(null)
    expect(await library.search("q")).toEqual([])
  })

  it("ranks a picture's own passage above one that only shares a page", async () => {
    const library = new ImageLibrary(null)
    await library.add({ id: "a", name: "a.pdf" }, [picture({ pageNumber: 1 }), picture({ pageNumber: 5 }), picture({ pageNumber: 9 })], [undefined, 7, undefined])
    const refs = library.related([{ documentId: "a", chunkIndex: 0, page: 1 }, { documentId: "a", chunkIndex: 7, page: 5 }], [], 3)
    expect(refs.map((ref) => ref.id)).toEqual(["a-image-1", "a-image-0"])
  })
})

describe("answering with pictures", () => {
  function engineWith(generateText: (messages: ChatMessage[]) => Promise<string>) {
    const engine = new RAGEngine()
    Object.assign(engine as unknown as Record<string, unknown>, {
      isInitialized: true,
      aiClient: {
        embeddingSpaceId: "s", lexicalOnly: false, generateText,
        cosineSimilarity: (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0),
        generateEmbedding: async () => [1, 0], generateEmbeddings: async (texts: string[]) => texts.map(() => [1, 0]),
      },
    })
    return engine
  }
  const doc = (): Document => ({
    id: "a", name: "a.pdf", content: "x", chunks: ["Revenue grew in the south region last year."], chunkPages: [1],
    embeddings: [[1, 0]], embeddingSpace: "s", uploadedAt: new Date(),
  })
  const settings = { ...DEFAULT_PIPELINE_SETTINGS, queryRewriteEnabled: false, hydeEnabled: false, stepBackEnabled: false, rateLimitEnabled: false }
  const pictures = (messages: ChatMessage[]) =>
    messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.filter((p: ContentPart) => p.type === "image")))
  const isCheck = (messages: ChatMessage[]) => String(messages[0].content).includes("fact-checker")
  const PASS = JSON.stringify({ claims: [{ claim: "c", supported: true }], verdict: "pass" })

  async function setup(answer: (messages: ChatMessage[]) => string) {
    const calls: ChatMessage[][] = []
    const engine = engineWith(async (messages) => {
      calls.push(messages)
      return answer(messages)
    })
    await engine.addDocument(doc())
    const library = new ImageLibrary(null)
    await library.add({ id: "a", name: "a.pdf" }, [picture({ pageNumber: 1 })])
    engine.setImageSource(library)
    return { engine, calls }
  }
  const respond = (messages: ChatMessage[]) => (isCheck(messages) ? PASS : "Revenue grew [a.pdf, p.1].")

  it("returns related pictures without sending any while the switch is off", async () => {
    const { engine, calls } = await setup(respond)
    const result = await engine.query("How did revenue develop in the south region?", { settings })
    expect(result.images?.map((image) => image.id)).toEqual(["a-image-0"])
    expect(calls.flatMap(pictures)).toHaveLength(0)
  })

  it("shows them to both the answering and the fact-checking call", async () => {
    const { engine, calls } = await setup(respond)
    await engine.query("How did revenue develop in the south region?", { settings: { ...settings, visionEnabled: true } })
    expect(calls).toHaveLength(2)
    expect(calls.map((messages) => pictures(messages).length)).toEqual([1, 1])
  })

  it("falls back to text, with a warning, when the model refuses pictures", async () => {
    const { engine, calls } = await setup((messages) => {
      if (pictures(messages).length) throw new AIProviderError("no images", 400)
      return respond(messages)
    })
    const result = await engine.query("How did revenue develop in the south region?", { settings: { ...settings, visionEnabled: true } })
    expect(result.answer).toContain("Revenue grew")
    expect(result.warnings?.join()).toContain("did not accept pictures")
    expect(pictures(calls[calls.length - 1])).toHaveLength(0)
  })

  it("adds a passage without losing page numbers", async () => {
    const { engine } = await setup(respond)
    const updated = await engine.addPassages("a", [{ content: "[Image: chart]", page: 4 }])
    expect(updated.chunkPages).toEqual([1, 4])
    expect(updated.embeddings).toHaveLength(2)
    await expect(engine.addPassages("gone", [{ content: "x" }])).rejects.toThrow("no longer loaded")
  })
})

describe("cloud picture matching", () => {
  it("sends the documented request for each provider", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ embedding: { values: [3, 4] }, data: [{ embedding: [3, 4] }], embeddings: { float: [[3, 4]] } }))
    })
    const image = new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" })
    for (const provider of ["googleai", "voyage", "cohere"] as const) {
      const vector = await createVisualEmbedder(provider, "k")!.embedImage(image)
      expect(vector[0]).toBeCloseTo(0.6)
    }
    expect(requests.map((r) => new URL(r.url).pathname)).toEqual([
      "/v1beta/models/gemini-embedding-2:embedContent", "/v1/multimodalembeddings", "/v2/embed",
    ])
    expect(requests[0].body.content).toEqual({ parts: [{ inline_data: { mime_type: "image/jpeg", data: "AQID" } }] })
    expect(requests[1].body.inputs).toEqual([{ content: [{ type: "image_base64", image_base64: "data:image/jpeg;base64,AQID" }] }])
    expect(requests[2].body).toMatchObject({ input_type: "image", images: ["data:image/jpeg;base64,AQID"] })
  })

  it("stays off without a key and rejects unknown saved modes", () => {
    expect(createVisualEmbedder("voyage")).toBeNull()
    expect(sanitizePipelineSettings({ imageMatching: "nonsense" }).imageMatching).toBe("off")
  })
})
