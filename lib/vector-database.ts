import { createHash } from "node:crypto"
import { logger } from "./logger"
import { calculateKeywordScore, enhancedKeywordSimilarity } from "./keyword-scoring"
import type { SearchOptions, SearchResult, VectorDBConfig, VectorDocument } from "./vector-database-types"
import { createZeroVector } from "./vector-dimensions"

export type { SearchOptions, SearchResult, VectorDBConfig, VectorDocument }

export abstract class VectorDatabase {
  protected config: VectorDBConfig
  protected isInitialized = false

  constructor(config: VectorDBConfig) {
    this.config = config
  }

  abstract initialize(): Promise<void>
  abstract addDocuments(documents: VectorDocument[]): Promise<void>
  abstract search(query: string, embedding: number[], options: SearchOptions): Promise<SearchResult[]>
  abstract deleteDocument(documentId: string): Promise<void>
  abstract clear(): Promise<void>
  abstract testConnection(): Promise<boolean>

  protected validateConfig(): void {
    if (!this.config) {
      throw new Error("Vector database configuration is required")
    }
  }
}

/**
 * How much meaning and exact words count in a hybrid score. Quoted phrases,
 * numbers, acronyms and very short queries lean on words; "how", "why" and
 * "compare" questions lean on meaning.
 */
function adaptiveHybridWeights(query: string): { semantic: number; keyword: number } {
  const keywordPatterns = [
    /\b(exact|specific|definition|meaning|what is)\b/i,
    /\b(article|section|clause|paragraph|page)\s*\d+/i,
    /\b\d+\.?\d*\s*(%|percent)/i,
    /"[^"]+"/,
    /\b[A-Z]{2,}\b/,
  ]
  const semanticPatterns = [
    /\b(explain|describe|summarize|overview|concept)\b/i,
    /\b(how|why|what happens|relationship)\b/i,
    /\b(compare|contrast|difference|similar)\b/i,
    /\b(main|key|important|significant)\b/i,
  ]
  const words = query.split(/\s+/).length
  const count = (patterns: RegExp[]) => patterns.filter((pattern) => pattern.test(query)).length * 0.1
  const lean = count(semanticPatterns) + (words > 10 ? 0.1 : 0) - count(keywordPatterns) - (words <= 3 ? 0.15 : 0)
  const semantic = Math.max(0.3, Math.min(0.8, 0.55 + lean))
  const keyword = Math.max(0.2, Math.min(0.7, 0.45 - lean))
  return { semantic: semantic / (semantic + keyword), keyword: keyword / (semantic + keyword) }
}

import type { Pinecone as PineconeClient, Index as PineconeIndex } from "@pinecone-database/pinecone"

class PineconeDatabase extends VectorDatabase {
  private pinecone!: PineconeClient
  private index: PineconeIndex | null = null
  /** Dimension of the existing index, or null when it still has to be created. */
  private indexDimension: number | null = null

  private get indexName(): string {
    return this.config.indexName || "pdf-documents"
  }

  async initialize(): Promise<void> {
    try {
      this.validateConfig()

      if (!this.config.apiKey) {
        throw new Error("Pinecone API key is required")
      }

      this.pinecone = await this.connect(this.config.apiKey)

      try {
        await this.openIndex()
      } catch (error) {
        // Only "not found" is fine: the index is then created on the first upsert,
        // when the real embedding dimension is known. A wrong key must be reported.
        if (!(error instanceof Error && error.name === "PineconeNotFoundError")) throw error
        this.index = null
        this.indexDimension = null
      }

      this.isInitialized = true
    } catch (error) {
      console.error("Failed to initialize Pinecone:", error)
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      throw new Error(`Pinecone initialization failed: ${errorMessage}`)
    }
  }

  private async connect(apiKey: string): Promise<PineconeClient> {
    const { Pinecone } = await import("@pinecone-database/pinecone")
    // The client reads this variable only when it is given no key. Self-hosters set it to use Pinecone Local.
    const controllerHostUrl = process.env.PINECONE_CONTROLLER_HOST
    return new Pinecone({ apiKey, ...(controllerHostUrl && { controllerHostUrl }) })
  }

  private async openIndex(): Promise<void> {
    const described = await this.pinecone.indexes.describe(this.indexName)
    const { host } = described
    // The Pinecone Local emulator has no TLS; the client assumes https.
    this.index = this.pinecone.index({ host: /^localhost(:|$)/.test(host) ? `http://${host}` : host })
    try {
      this.indexDimension = described.dimension ?? null
    } catch {
      // The getter throws when the server's reply has no dimension (Pinecone Local's has none).
      // Pinecone itself then rejects vectors of the wrong length.
      this.indexDimension = null
    }
  }

  private async ensureIndex(dimension: number): Promise<PineconeIndex> {
    if (!this.index) {
      logger.debug(`Creating Pinecone index: ${this.indexName} (dimension ${dimension})`)
      await this.pinecone.indexes.create({
        name: this.indexName,
        dimension,
        metric: "cosine",
        spec: { serverless: { cloud: "aws", region: "us-east-1" } },
        waitUntilReady: true,
        suppressConflicts: true,
      })
      await this.openIndex()
    }
    if (!this.index) throw new Error(`Pinecone index "${this.indexName}" is not available`)
    if (this.indexDimension && this.indexDimension !== dimension) {
      throw new Error(
        `Pinecone index "${this.indexName}" has dimension ${this.indexDimension}, but the current embedding model produces ${dimension}. ` +
          `Use a different index name or delete the index.`,
      )
    }
    return this.index
  }

  async addDocuments(documents: VectorDocument[]): Promise<void> {
    if (!this.isInitialized) {
      await this.initialize()
    }
    if (documents.length === 0) return

    try {
      const index = await this.ensureIndex(documents[0].embedding.length)
      const records = documents.map((doc) => {
        const ts = doc.metadata.timestamp
        return {
          id: doc.id,
          values: doc.embedding,
          metadata: {
            // Pinecone caps metadata at 40KB per record, including the other fields.
            content: doc.content.substring(0, 30000),
            source: String(doc.metadata.source ?? ""),
            documentId: String(doc.metadata.documentId ?? ""),
            chunkIndex: Number(doc.metadata.chunkIndex ?? 0),
            // Arrives as a string after the JSON hop through /api/vector-db.
            timestamp: new Date(ts ?? Date.now()).toISOString(),
          },
        }
      })

      // Pinecone limits a request to 2MB / 1000 records; 100 keeps large vectors safe.
      for (let i = 0; i < records.length; i += 100) {
        await index.upsert({ records: records.slice(i, i + 100) })
      }
    } catch (error) {
      console.error("Failed to add documents to Pinecone:", error)
      throw error
    }
  }

  async search(query: string, embedding: number[], options: SearchOptions): Promise<SearchResult[]> {
    if (!this.isInitialized) {
      await this.initialize()
    }
    if (!this.index) return [] // Nothing has been indexed yet

    const limit = options.limit || 10
    const hasEmbedding = Array.isArray(embedding) && embedding.length > 0
    if (options.mode === "semantic" && !hasEmbedding) {
      console.warn("No embedding provided for semantic search")
      return []
    }

    const filter = options.documentIds?.length
      ? { documentId: { $in: options.documentIds } } : undefined
    // Keyword/hybrid re-score a wider pool locally (Pinecone has no text search).
    const topK = options.mode === "semantic" ? limit : Math.min(1000, limit * (options.mode === "keyword" ? 10 : 5))

    try {
      const response = await this.index.query({
        vector: hasEmbedding ? embedding : createZeroVector(this.indexDimension ?? this.config.dimension),
        topK,
        includeMetadata: true,
        includeValues: false,
        ...(filter ? { filter } : {}),
      })

      const matches = (response.matches ?? []).map((match) => ({
        id: match.id,
        content: String(match.metadata?.content ?? ""),
        semanticScore: hasEmbedding ? match.score ?? 0 : 0,
        metadata: match.metadata ?? {},
      }))

      if (options.mode === "semantic") {
        return matches
          .filter((m) => options.threshold === undefined || m.semanticScore >= options.threshold)
          .map((m) => ({ id: m.id, content: m.content, score: m.semanticScore, metadata: { ...m.metadata, searchMode: "semantic" } }))
      }

      const weights = adaptiveHybridWeights(query)
      return matches
        .map((m) => {
          const keywordScore = calculateKeywordScore(query, m.content)
          const score = options.mode === "keyword" || !hasEmbedding
            ? keywordScore
            : m.semanticScore * weights.semantic + keywordScore * weights.keyword
          return {
            id: m.id,
            content: m.content,
            score,
            metadata: { ...m.metadata, searchMode: options.mode, semanticScore: m.semanticScore, keywordScore },
          }
        })
        .filter((r) => r.score >= (options.threshold ?? (options.mode === "keyword" ? 0.01 : 0.05)))
        .sort((x, y) => y.score - x.score)
        .slice(0, limit)
    } catch (error) {
      console.error("Failed to search Pinecone:", error)
      throw error
    }
  }

  async deleteDocument(documentId: string): Promise<void> {
    if (!this.isInitialized) {
      await this.initialize()
    }

    if (!this.index) return

    try {
      try {
        await this.index.deleteMany({ filter: { documentId: { $eq: documentId } } })
      } catch (error) {
        // Serverless indexes, the kind created above, may refuse to delete by filter.
        if (!(error instanceof Error && error.name === "PineconeBadRequestError")) throw error
        await this.deleteByIdPrefix(this.index, `${documentId}_`)
      }
    } catch (error) {
      console.error("Failed to delete document from Pinecone:", error)
      throw error
    }
  }

  /** Passage ids start with their document's id. */
  private async deleteByIdPrefix(index: PineconeIndex, prefix: string): Promise<void> {
    const ids: string[] = []
    let paginationToken: string | undefined
    do {
      const page = await index.listPaginated({ prefix, paginationToken })
      ids.push(...(page.vectors ?? []).flatMap(({ id }) => id ?? []))
      paginationToken = page.pagination?.next
    } while (paginationToken)
    // One request takes at most 1000 ids.
    for (let i = 0; i < ids.length; i += 1000) await index.deleteMany({ ids: ids.slice(i, i + 1000) })
  }

  async clear(): Promise<void> {
    if (!this.isInitialized) {
      await this.initialize()
    }

    if (!this.index) return

    try {
      await this.index.deleteAll()
    } catch (error) {
      // An index that never held a record has nothing to clear.
      if (error instanceof Error && error.name === "PineconeNotFoundError") return
      console.error("Failed to clear Pinecone index:", error)
      throw error
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      if (!this.config.apiKey) {
        return false
      }

      const testClient = await this.connect(this.config.apiKey)
      await testClient.indexes.list()
      return true
    } catch (error) {
      console.error("Pinecone connection test failed:", error)
      return false
    }
  }
}

/** "https://host:port" | "host:port" -> client connection params (http for localhost). */
export function parseWeaviateUrl(url: string | undefined): { scheme: string; host: string } {
  const raw = (url || "localhost:8080").trim().replace(/\/+$/, "")
  const match = raw.match(/^(https?):\/\/(.+)$/i)
  if (match) return { scheme: match[1].toLowerCase(), host: match[2] }
  return { scheme: /^(localhost|127\.0\.0\.1)(:|$)/.test(raw) ? "http" : "https", host: raw }
}

interface WeaviateHit {
  content?: string
  source?: string
  documentId?: string
  chunkIndex?: number
  _additional?: { id?: string; distance?: number; score?: string | number }
}

/** Weaviate object ids are UUIDs: a version 5 one from the chunk id, so re-uploads overwrite. */
export function weaviateId(id: string): string {
  const dnsNamespace = Buffer.from("6ba7b8109dad11d180b400c04fd430c8", "hex")
  const hash = createHash("sha1").update(dnsNamespace).update(id).digest()
  hash[6] = (hash[6] & 0x0f) | 0x50
  hash[8] = (hash[8] & 0x3f) | 0x80
  return hash.toString("hex", 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")
}

/**
 * Talks to Weaviate's REST and GraphQL API directly. The current official client
 * needs a second, gRPC port, which many self-hosted servers do not expose; the
 * older client that did not is no longer maintained.
 */
class WeaviateDatabase extends VectorDatabase {
  /** Weaviate class names must start with an upper-case letter. */
  private get className(): string {
    const raw = (this.config.collection || "Document").replace(/[^A-Za-z0-9_]/g, "")
    return raw.charAt(0).toUpperCase() + raw.slice(1)
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { scheme, host } = parseWeaviateUrl(this.config.url)
    const response = await fetch(`${scheme}://${host}/v1/${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // A redirect could lead to an address the route's private-network check never saw.
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    }).catch((error: unknown) => {
      // fetch only says "fetch failed".
      throw new Error(`Weaviate did not answer at ${host}`, { cause: error })
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`Weaviate request failed (HTTP ${response.status}): ${text.slice(0, 300)}`)
    return (text ? JSON.parse(text) : undefined) as T
  }

  async initialize(): Promise<void> {
    try {
      const existing = await this.request<{ classes?: Array<{ class?: string }> }>("GET", "schema")
      if (!existing.classes?.some((cls) => cls.class === this.className)) {
        logger.debug(`Creating Weaviate class '${this.className}'...`)
        try {
          await this.request("POST", "schema", {
            class: this.className,
            // The app supplies its own embeddings; no server-side vectorizer.
            vectorizer: "none",
            properties: [
              { name: "content", dataType: ["text"] },
              { name: "source", dataType: ["text"] },
              // Exact-match ids, not word-tokenized
              { name: "documentId", dataType: ["text"], tokenization: "field" },
              { name: "chunkIndex", dataType: ["int"] },
            ],
          })
        } catch (createError) {
          // Another request may have created it concurrently.
          if (!(createError instanceof Error && /already exists/i.test(createError.message))) throw createError
        }
      }
      this.isInitialized = true
    } catch (error) {
      console.error("Failed to initialize Weaviate:", error)
      throw error
    }
  }

  async addDocuments(documents: VectorDocument[]): Promise<void> {
    if (!this.isInitialized) await this.initialize()
    try {
      for (let i = 0; i < documents.length; i += 100) {
        const objects = documents.slice(i, i + 100).map((doc) => ({
          class: this.className,
          id: weaviateId(doc.id),
          properties: {
            content: doc.content,
            source: doc.metadata.source,
            documentId: doc.metadata.documentId,
            chunkIndex: doc.metadata.chunkIndex,
          },
          vector: doc.embedding,
        }))
        const results = await this.request<Array<{ result?: { errors?: { error?: Array<{ message?: string }> } } }>>(
          "POST", "batch/objects", { objects },
        )
        const failed = results.flatMap((r) => r.result?.errors?.error ?? []).map((e) => e.message).filter(Boolean)
        if (failed.length > 0) throw new Error(`Weaviate rejected ${failed.length} object(s): ${failed[0]}`)
      }
    } catch (error) {
      console.error("Failed to add documents to Weaviate:", error)
      throw error
    }
  }

  async search(query: string, embedding: number[], options: SearchOptions): Promise<SearchResult[]> {
    if (!this.isInitialized) await this.initialize()
    try {
      const hasEmbedding = Array.isArray(embedding) && embedding.length > 0
      if (options.mode === "semantic" && !hasEmbedding) return []

      // JSON strings and number lists are valid GraphQL literals, so user text cannot break out.
      const args = [`limit: ${Math.max(1, Math.floor(Number(options.limit) || 10))}`]
      if (options.documentIds?.length) {
        const ids = options.documentIds.map(
          (id) => `{ path: ["documentId"], operator: Equal, valueText: ${JSON.stringify(String(id))} }`,
        )
        args.push(`where: ${ids.length === 1 ? ids[0] : `{ operator: Or, operands: [${ids.join(", ")}] }`}`)
      }
      const vector = hasEmbedding ? JSON.stringify(embedding.map(Number)) : ""
      const text = JSON.stringify(String(query ?? ""))
      // nearVector and bm25 cannot be combined in one query; hybrid is its own operator.
      if (options.mode === "semantic") args.push(`nearVector: { vector: ${vector} }`)
      else if (options.mode === "keyword" || !hasEmbedding) args.push(`bm25: { query: ${text}, properties: ["content"] }`)
      else args.push(`hybrid: { query: ${text}, vector: ${vector}, alpha: 0.5, properties: ["content"] }`)

      const result = await this.request<{
        data?: { Get?: Record<string, WeaviateHit[] | null | undefined> }
        errors?: Array<{ message: string }>
      }>("POST", "graphql", {
        query: `{ Get { ${this.className}(${args.join(", ")}) { content source documentId chunkIndex _additional { id distance score } } } }`,
      })
      // GraphQL reports failures with HTTP 200.
      if (result.errors?.length) throw new Error(`Weaviate search failed: ${result.errors[0].message}`)

      return (result.data?.Get?.[this.className] ?? [])
        .map((hit) => {
          const extra = hit._additional ?? {}
          // nearVector reports cosine distance; bm25/hybrid report a score.
          const score = options.mode === "semantic" && typeof extra.distance === "number"
            ? 1 - extra.distance
            : Number(extra.score ?? 0)
          return {
            id: extra.id ?? `${hit.documentId}_${hit.chunkIndex}`,
            content: hit.content ?? "",
            score,
            metadata: {
              source: hit.source,
              documentId: hit.documentId,
              chunkIndex: hit.chunkIndex,
              searchMode: options.mode,
            },
          }
        })
        .filter((r) => options.threshold === undefined || r.score >= options.threshold)
    } catch (error) {
      console.error("Failed to search Weaviate:", error)
      throw error
    }
  }

  async deleteDocument(documentId: string): Promise<void> {
    if (!this.isInitialized) await this.initialize()
    try {
      await this.request("DELETE", "batch/objects", {
        match: { class: this.className, where: { path: ["documentId"], operator: "Equal", valueText: documentId } },
      })
    } catch (error) {
      console.error("Failed to delete document from Weaviate:", error)
      throw error
    }
  }

  async clear(): Promise<void> {
    if (!this.isInitialized) await this.initialize()
    try {
      await this.request("DELETE", `schema/${this.className}`)
      this.isInitialized = false
      await this.initialize() // Recreate the schema
    } catch (error) {
      console.error("Failed to clear Weaviate collection:", error)
      throw error
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      if (!this.isInitialized) await this.initialize()
      await this.request("GET", "meta")
      return true
    } catch (error) {
      console.error("Weaviate connection test failed:", error)
      return false
    }
  }
}

class LocalVectorDatabase extends VectorDatabase {
  private documents: VectorDocument[] = []

  async initialize(): Promise<void> {
    this.isInitialized = true
    logger.debug("Local vector database initialized")
  }

  async addDocuments(documents: VectorDocument[]): Promise<void> {
    this.documents.push(...documents)
  }

  async search(query: string, embedding: number[], options: SearchOptions): Promise<SearchResult[]> {
    const results: SearchResult[] = []

    // Dynamic thresholds based on search mode
    const getThreshold = (mode: string) => {
      switch (mode) {
        case "semantic": return options.threshold || 0.1  // 10%
        case "keyword": return options.threshold ?? 0       // 0 for literal matches
        case "hybrid": return options.threshold || 0.05    // 5% - balanced
        default: return options.threshold || 0.1
      }
    }

    const threshold = getThreshold(options.mode)

    const allowed = options.documentIds?.length ? new Set(options.documentIds) : null
    for (const doc of this.documents) {
      if (allowed && !allowed.has(doc.metadata.documentId)) continue
      let score = 0

      if (options.mode === "semantic") {
        // Pure semantic search
        if (embedding && embedding.length > 0) {
          score = this.cosineSimilarity(embedding, doc.embedding)
        } else {
          // If no embedding available, skip this document for semantic search
          continue
        }
      } else if (options.mode === "keyword") {
        // Pure keyword search - doesn't require embeddings
        score = enhancedKeywordSimilarity(query, doc.content)
      } else if (options.mode === "hybrid") {
        // Hybrid search - combine both with adaptive weights
        let semanticScore = 0
        let keywordScore = 0

        // Try semantic search if embeddings available
        if (embedding && embedding.length > 0) {
          semanticScore = this.cosineSimilarity(embedding, doc.embedding)
        }

        // Always do keyword search
        keywordScore = enhancedKeywordSimilarity(query, doc.content)

        // Get adaptive weights based on query type
        const weights = adaptiveHybridWeights(query)
        
        // Combine with adaptive weights; fallback if only one available
        if (semanticScore > 0 && keywordScore > 0) {
          score = semanticScore * weights.semantic + keywordScore * weights.keyword
        } else if (semanticScore > 0) {
          score = semanticScore
        } else {
          score = keywordScore
        }
      }

      if (score >= threshold) {
        results.push({
          id: doc.id,
          content: doc.content,
          score,
          metadata: {
            ...doc.metadata,
            searchMode: options.mode,
            threshold: threshold,
            debug: {
              originalScore: score,
              thresholdUsed: threshold,
              searchMode: options.mode
            }
          },
        })
      }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, options.limit || 10)
  }

  async deleteDocument(documentId: string): Promise<void> {
    this.documents = this.documents.filter((doc) => doc.metadata.documentId !== documentId)
  }

  async clear(): Promise<void> {
    this.documents = []
  }

  async testConnection(): Promise<boolean> {
    return true
  }

  private cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) return 0
    const dotProduct = a.reduce((sum, val, i) => sum + val * b[i], 0)
    const magnitudeA = Math.sqrt(a.reduce((sum, val) => sum + val * val, 0))
    const magnitudeB = Math.sqrt(b.reduce((sum, val) => sum + val * val, 0))
    if (magnitudeA === 0 || magnitudeB === 0) return 0
    return dotProduct / (magnitudeA * magnitudeB)
  }
}

export function createVectorDatabase(config: VectorDBConfig): VectorDatabase {
  switch (config.provider) {
    case "pinecone":
      return new PineconeDatabase(config)
    case "weaviate":
      return new WeaviateDatabase(config)
    case "local":
    default:
      return new LocalVectorDatabase(config)
  }
}
