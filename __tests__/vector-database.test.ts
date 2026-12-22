import { afterEach, describe, expect, it, vi } from "vitest"
import type { VectorDocument } from "@/lib/vector-database-types"

const pinecone = vi.hoisted(() => ({
  upsert: vi.fn<(options: { records: Array<{ metadata: { timestamp: string } }> }) => Promise<void>>(async () => {}),
  query: vi.fn(async () => ({ matches: [{ id: "d_0", score: 0.9, metadata: { content: "hello", documentId: "d", chunkIndex: 0 } }] })),
  describe: vi.fn(async () => ({ dimension: 3, host: "docs-abc.svc.pinecone.io" })),
  create: vi.fn(async () => {}),
  deleteMany: vi.fn<(options: { filter?: unknown; ids?: string[] }) => Promise<void>>(async () => {}),
  listPaginated: vi.fn<(options: { prefix: string; paginationToken?: string }) => Promise<unknown>>(async () => ({ vectors: [] })),
}))
vi.mock("@pinecone-database/pinecone", () => ({
  Pinecone: class {
    index() {
      return { upsert: pinecone.upsert, query: pinecone.query, deleteMany: pinecone.deleteMany, listPaginated: pinecone.listPaginated }
    }
    indexes = { describe: pinecone.describe, create: pinecone.create }
  },
}))

import { createVectorDatabase, parseWeaviateUrl, weaviateId } from "@/lib/vector-database"
import { VectorDatabaseClient } from "@/lib/vector-database-client"

const docs = (n: number, dim = 3): VectorDocument[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `d_${i}`,
    content: `chunk ${i}`,
    embedding: Array(dim).fill(0.1),
    // Arrives as a string after the JSON hop through /api/vector-db
    metadata: { source: "d.pdf", chunkIndex: i, documentId: "d", timestamp: "2026-10-08T00:00:00.000Z" as unknown as Date },
  }))

afterEach(() => vi.clearAllMocks())

describe("Pinecone adapter", () => {
  it("upserts { records } in batches of 100 with an ISO timestamp", async () => {
    const db = createVectorDatabase({ provider: "pinecone", apiKey: "k" })
    await db.addDocuments(docs(250))
    expect(pinecone.upsert).toHaveBeenCalledTimes(3)
    const first = pinecone.upsert.mock.calls[0][0]
    expect(first.records).toHaveLength(100)
    expect(first.records[0].metadata.timestamp).toBe("2026-10-08T00:00:00.000Z")
  })

  it("refuses vectors whose dimension does not match the index", async () => {
    const db = createVectorDatabase({ provider: "pinecone", apiKey: "k" })
    await expect(db.addDocuments(docs(1, 5))).rejects.toThrow(/dimension 3/)
  })

  it("reports a rejected key instead of acting as if the index were empty", async () => {
    pinecone.describe.mockRejectedValueOnce(Object.assign(new Error("Invalid API key"), { name: "PineconeAuthorizationError" }))
    await expect(createVectorDatabase({ provider: "pinecone", apiKey: "bad" }).initialize()).rejects.toThrow(/Invalid API key/)
  })

  it("creates a missing index with the size of the first vector", async () => {
    pinecone.describe.mockRejectedValueOnce(Object.assign(new Error("nope"), { name: "PineconeNotFoundError" }))
    await createVectorDatabase({ provider: "pinecone", apiKey: "k" }).addDocuments(docs(1))
    expect(pinecone.create).toHaveBeenCalledWith(expect.objectContaining({ dimension: 3, metric: "cosine" }))
  })

  it("translates documentIds into a metadata $in filter", async () => {
    const db = createVectorDatabase({ provider: "pinecone", apiKey: "k" })
    const hits = await db.search("", [0.1, 0.1, 0.1], { mode: "semantic", limit: 5, documentIds: ["d"] })
    expect(pinecone.query).toHaveBeenCalledWith(expect.objectContaining({ topK: 5, filter: { documentId: { $in: ["d"] } } }))
    expect(hits[0]).toMatchObject({ id: "d_0", score: 0.9, content: "hello" })
  })

  it("deletes a document by its passage ids when the index refuses filters", async () => {
    pinecone.deleteMany.mockRejectedValueOnce(Object.assign(new Error("Serverless indexes do not support deleting with metadata filtering"), { name: "PineconeBadRequestError" }))
    pinecone.listPaginated
      .mockResolvedValueOnce({ vectors: [{ id: "d_0" }, { id: "d_1" }], pagination: { next: "p2" } })
      .mockResolvedValueOnce({ vectors: [{ id: "d_2" }] })
    await createVectorDatabase({ provider: "pinecone", apiKey: "k" }).deleteDocument("d")
    expect(pinecone.listPaginated).toHaveBeenLastCalledWith({ prefix: "d_", paginationToken: "p2" })
    expect(pinecone.deleteMany).toHaveBeenLastCalledWith({ ids: ["d_0", "d_1", "d_2"] })
  })

  it("does not hide other delete failures", async () => {
    pinecone.deleteMany.mockRejectedValueOnce(Object.assign(new Error("down"), { name: "PineconeUnavailableError" }))
    await expect(createVectorDatabase({ provider: "pinecone", apiKey: "k" }).deleteDocument("d")).rejects.toThrow("down")
  })
})

describe("Weaviate adapter", () => {
  it("parses cluster URLs into scheme + host", () => {
    expect(parseWeaviateUrl("https://xyz.weaviate.cloud/")).toEqual({ scheme: "https", host: "xyz.weaviate.cloud" })
    expect(parseWeaviateUrl("http://10.0.0.5:8080")).toEqual({ scheme: "http", host: "10.0.0.5:8080" })
    expect(parseWeaviateUrl("localhost:8080")).toEqual({ scheme: "http", host: "localhost:8080" })
    expect(parseWeaviateUrl("my-cluster.weaviate.network")).toEqual({ scheme: "https", host: "my-cluster.weaviate.network" })
  })

  function stubWeaviate() {
    const requests: Array<{ url: string; init: RequestInit; body: any }> = [] // eslint-disable-line @typescript-eslint/no-explicit-any
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : undefined })
      if (url.endsWith("/schema")) return Response.json({ classes: [{ class: "Document" }] })
      if (url.endsWith("/graphql")) {
        return Response.json({ data: { Get: { Document: [{ content: "c", documentId: "d", chunkIndex: 2, _additional: { id: "u", distance: 0.25 } }] } } })
      }
      return Response.json([])
    })
    return requests
  }
  const weaviate = () => createVectorDatabase({ provider: "weaviate", url: "https://xyz.weaviate.cloud", apiKey: "secret" })

  it("batch-inserts objects with stable ids and our vectors", async () => {
    const requests = stubWeaviate()
    await weaviate().addDocuments(docs(150))
    const batches = requests.filter((r) => r.url === "https://xyz.weaviate.cloud/v1/batch/objects")
    expect(batches.map((r) => r.body.objects.length)).toEqual([100, 50])
    expect(batches[0].body.objects[0]).toMatchObject({ id: weaviateId("d_0"), class: "Document", vector: [0.1, 0.1, 0.1] })
    expect(batches[0].init).toMatchObject({ redirect: "error", headers: { Authorization: "Bearer secret" } })
    // The id the previous client produced, so existing collections are overwritten, not duplicated.
    expect(weaviateId("doc_0")).toBe("f7991700-86e4-576a-8450-8901f868e1ab")
    vi.unstubAllGlobals()
  })

  it("keeps user text inside the query string and turns distance into a score", async () => {
    const requests = stubWeaviate()
    const hits = await weaviate().search("", [0.1], { mode: "semantic", limit: 5, documentIds: ['a" }'] })
    expect(hits[0]).toMatchObject({ id: "u", score: 0.75, metadata: { documentId: "d", chunkIndex: 2 } })
    expect(requests.at(-1)?.body.query).toContain('valueText: "a\\" }"')
    vi.unstubAllGlobals()
  })
})

describe("VectorDatabaseClient", () => {
  it("never calls the server for the local provider (the browser index is the store)", async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal("fetch", fetchSpy)
    const client = new VectorDatabaseClient({ provider: "local" })
    await client.initialize()
    await client.addDocuments(docs(3))
    expect(await client.search("q", [1], { mode: "semantic" })).toEqual([])
    expect(await client.testConnection()).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it("maps remote hits back to (documentId, chunkIndex)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            results: [
              { id: "x", content: "c", score: 0.8, metadata: { documentId: "doc", chunkIndex: 4 } },
              { id: "y", content: "c", score: 0.7, metadata: { source: "no ids" } },
            ],
          }),
        ),
      ),
    )
    const client = new VectorDatabaseClient({ provider: "pinecone", apiKey: "k" })
    expect(await client.searchChunks([1, 2], 10, ["doc"])).toEqual([{ documentId: "doc", chunkIndex: 4, score: 0.8 }])
    vi.unstubAllGlobals()
  })
})
