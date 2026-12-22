// @vitest-environment node
/** Runs against real servers in CI (see .github/workflows/ci.yml); skipped when none are configured. */
import { describe, expect, it } from "vitest"
import { createVectorDatabase } from "@/lib/vector-database"
import type { VectorDBConfig, VectorDocument } from "@/lib/vector-database-types"

const stores: Array<[string, boolean, VectorDBConfig]> = [
  ["Weaviate", !!process.env.WEAVIATE_TEST_URL, { provider: "weaviate", url: process.env.WEAVIATE_TEST_URL, collection: "ci_documents" }],
  ["Pinecone Local", !!process.env.PINECONE_CONTROLLER_HOST, { provider: "pinecone", apiKey: "pclocal", indexName: "ci-documents" }],
]

const doc = (documentId: string, chunkIndex: number, content: string, embedding: number[]): VectorDocument => ({
  id: `${documentId}_${chunkIndex}`, content, embedding,
  metadata: { source: `${documentId}.pdf`, documentId, chunkIndex, timestamp: new Date() },
})

describe.each(stores)("%s", (_name, configured, config) => {
  it.skipIf(!configured)("stores, searches, filters, overwrites and deletes", { timeout: 60_000 }, async () => {
    if (config.provider === "pinecone") {
      // The emulator still expects the previous shape of this one request; the client sends the current one.
      const created = await fetch(`${process.env.PINECONE_CONTROLLER_HOST}/indexes`, {
        method: "POST",
        headers: { "content-type": "application/json", "api-key": "pclocal" },
        body: JSON.stringify({ name: config.indexName, dimension: 3, metric: "cosine", spec: { serverless: { cloud: "aws", region: "us-east-1" } } }),
      })
      expect(created.status).toBe(201)
    }
    const db = createVectorDatabase(config)
    await db.initialize()
    expect(await db.testConnection()).toBe(true)
    await db.addDocuments([
      doc("doc-x1", 0, "The warranty lasts two years", [1, 0, 0]),
      doc("doc-x1", 1, "Shipping takes five days", [0, 1, 0]),
      doc("doc-y2", 0, "Revenue rose in the south", [0.9, 0.1, 0]),
    ])
    const search = async (documentIds?: string[]) =>
      (await db.search("", [1, 0, 0], { mode: "semantic", limit: 3, documentIds })).map((hit) => ({
        ...hit, metadata: hit.metadata as { documentId: string; chunkIndex: number },
      }))
    await expect.poll(async () => (await search()).length, { timeout: 20_000 }).toBe(3)
    const hits = await search()
    expect(hits[0]).toMatchObject({ content: "The warranty lasts two years", metadata: { documentId: "doc-x1" } })
    expect(Number(hits[0].metadata.chunkIndex)).toBe(0)
    expect(hits[0].score).toBeCloseTo(1, 1)
    expect((await search(["doc-y2"])).map((h) => h.metadata.documentId)).toEqual(["doc-y2"])
    expect(await search(["doc-x1", "doc-y2"])).toHaveLength(3)
    expect((await db.search("warranty", [1, 0, 0], { mode: "hybrid", limit: 3 }))[0].content).toContain("warranty")

    await db.addDocuments([doc("doc-x1", 0, "The warranty lasts three years", [1, 0, 0])])
    await expect.poll(async () => (await search())[0].content, { timeout: 20_000 }).toContain("three")
    expect(await search()).toHaveLength(3)

    await db.deleteDocument("doc-x1")
    await expect.poll(async () => (await search()).map((h) => h.metadata.documentId), { timeout: 20_000 }).toEqual(["doc-y2"])
    await db.clear()
    await expect.poll(async () => (await search()).length, { timeout: 20_000 }).toBe(0)
  })
})
