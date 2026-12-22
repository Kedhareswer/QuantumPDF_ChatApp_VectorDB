"use client"

/**
 * The pictures found in the user's documents: stored in this browser, linked to
 * the text around them, and searchable.
 *
 * They become findable in three independent ways, each optional beyond the first:
 *   1. by position: a picture on the page (or in the passage) an answer uses;
 *   2. by words: an AI description, indexed as an ordinary passage;
 *   3. by looks: an image embedding compared with the question's embedding.
 * Vectors are stored per embedding space and never compared across spaces.
 */
import type { ExtractedImage } from "@/types/multimodal-types"
import type { AIClient } from "./ai-client"
import { logger } from "./logger"
import type { VisualEmbedder } from "./visual-embed"

export interface LibraryImage {
  id: string
  documentId: string
  documentName: string
  page?: number
  /** Short human label: caption, alt text or position. */
  label: string
  /** AI description plus the text visible in the picture. */
  description?: string
  /** Passage that holds the description, or the passage this picture belongs to. */
  chunkIndex?: number
  mimeType: string
  width: number
  height: number
  blob: Blob
  vectors: Record<string, Float32Array>
}

export interface ImageRef {
  id: string
  documentId: string
  documentName: string
  page?: number
  label: string
}

export interface ImageHit {
  imageId: string
  documentId: string
  chunkIndex?: number
}

interface ChunkPosition {
  documentId?: string
  chunkIndex?: number
  page?: number
  pageEnd?: number
}

/** What the answering engine needs from the library. */
export interface ImageSource {
  /** Changes whenever answers could change. */
  readonly version: number
  search(question: string, documentIds?: string[]): Promise<ImageHit[]>
  related(chunks: ChunkPosition[], hits: ImageHit[], limit: number): ImageRef[]
  load(id: string): Promise<{ mimeType: string; dataBase64: string } | null>
}

export interface ImageBackend {
  all(): Promise<LibraryImage[]>
  put(image: LibraryImage): Promise<void>
  remove(ids: string[]): Promise<void>
}

const DB_NAME = "quantum-pdf-images"
const STORE = "images"

/** A database of its own, so the saved-session database needs no upgrade. */
export function createImageBackend(): ImageBackend | null {
  if (typeof indexedDB === "undefined") return null
  let db: Promise<IDBDatabase> | null = null
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" })
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => {
        db = null
        reject(req.error)
      }
    }))
  const run = async <T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const tx = (await open()).transaction(STORE, mode)
    const req = act(tx.objectStore(STORE))
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(req ? req.result : undefined)
      tx.onabort = tx.onerror = () => reject(tx.error)
    })
  }
  return {
    all: async () => (await run<LibraryImage[]>("readonly", (store) => store.getAll())) ?? [],
    put: async (image) => void (await run("readwrite", (store) => store.put(image))),
    remove: async (ids) => void (await run("readwrite", (store) => ids.forEach((id) => store.delete(id)))),
  }
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",")
  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "image/jpeg"
  const binary = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ""
  // In slices: String.fromCharCode(...bytes) overflows the stack on real images.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

const DESCRIBE_PROMPT = `Describe this picture from a document so that it can be found and quoted later.
Reply in plain text with exactly two parts:
DESCRIPTION: 2-4 factual sentences. For a chart or table give the title, axes, units, series and the values you can read. Do not guess values you cannot read.
TEXT: every word and number visible in the picture, or "none".`

/** One picture in, a searchable description out. Sends the picture to the configured provider. */
export async function describeImage(client: AIClient, image: LibraryImage, signal?: AbortSignal): Promise<string> {
  const reply = await client.generateText(
    [
      {
        role: "user",
        content: [
          { type: "text", text: `${DESCRIBE_PROMPT}\n\nWhere it appears: ${image.documentName}${image.page ? `, page ${image.page}` : ""}. ${image.label}` },
          { type: "image", mimeType: image.mimeType, dataBase64: await blobToBase64(image.blob) },
        ],
      },
    ],
    { temperature: 0, maxTokens: 4096, effort: "low", signal },
  )
  return reply.trim()
}

export function imageLabel(picture: Pick<ExtractedImage, "caption" | "altText" | "pageNumber">, index: number): string {
  return (
    [picture.caption, picture.altText].filter(Boolean).join(" · ") ||
    (picture.pageNumber ? `Picture on page ${picture.pageNumber}` : `Picture ${index + 1}`)
  )
}

/** The passage indexed for a described picture. */
export function describedImagePassage(image: Pick<LibraryImage, "label" | "description">): string {
  return `[Image: ${image.label}]\n${image.description ?? ""}`.trim()
}

export class ImageLibrary implements ImageSource {
  private images = new Map<string, LibraryImage>()
  private embedder: VisualEmbedder | null = null
  private listeners = new Set<() => void>()
  private snapshot: LibraryImage[] = []
  private persist = true
  version = 0

  constructor(private readonly backend: ImageBackend | null) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Stable between changes, as useSyncExternalStore requires. */
  getSnapshot = (): LibraryImage[] => this.snapshot

  private changed(): void {
    this.version++
    this.snapshot = [...this.images.values()]
    this.listeners.forEach((listener) => listener())
  }

  setEmbedder(embedder: VisualEmbedder | null): void {
    this.embedder = embedder
    this.version++
  }

  /** Follows the "remember this session" switch. */
  async setPersistence(on: boolean): Promise<void> {
    this.persist = on
    if (on) for (const image of this.images.values()) await this.save(image)
    else await this.wipe(await this.storedIds())
  }

  private async storedIds(): Promise<string[]> {
    try {
      return (await this.backend?.all())?.map((image) => image.id) ?? []
    } catch {
      return []
    }
  }

  private async save(image: LibraryImage): Promise<void> {
    if (!this.persist || !this.backend) return
    try {
      await this.backend.put(image)
    } catch (error) {
      // Usually the storage quota. The picture still works until the page closes.
      logger.warn("Could not save an image in this browser:", error)
    }
  }

  private async wipe(ids: string[]): Promise<void> {
    if (ids.length === 0) return
    await this.backend?.remove(ids).catch((error) => logger.warn("Could not delete saved images:", error))
  }

  /** Load saved pictures for these documents and drop any whose document is gone. */
  async restore(documentIds: string[]): Promise<void> {
    if (!this.backend) return
    try {
      const wanted = new Set(documentIds)
      const orphans: string[] = []
      for (const image of await this.backend.all()) {
        if (wanted.has(image.documentId)) this.images.set(image.id, image)
        else orphans.push(image.id)
      }
      await this.wipe(orphans)
      this.changed()
    } catch (error) {
      logger.warn("Could not load saved images:", error)
    }
  }

  async add(document: { id: string; name: string }, extractedImages: ExtractedImage[], chunkIndexes: Array<number | undefined> = []): Promise<void> {
    for (const [index, picture] of extractedImages.entries()) {
      const chunkIndex = chunkIndexes[index]
      const image: LibraryImage = {
        id: `${document.id}-image-${index}`,
        documentId: document.id,
        documentName: document.name,
        page: picture.pageNumber,
        label: imageLabel(picture, index),
        ...(chunkIndex !== undefined && { chunkIndex }),
        mimeType: picture.mimeType,
        width: picture.width,
        height: picture.height,
        blob: dataUrlToBlob(picture.dataUrl),
        vectors: {},
      }
      this.images.set(image.id, image)
      await this.save(image)
    }
    if (extractedImages.length > 0) this.changed()
  }

  async update(id: string, patch: Partial<Pick<LibraryImage, "description" | "chunkIndex" | "vectors">>): Promise<void> {
    const image = this.images.get(id)
    if (!image) return
    const next = { ...image, ...patch, vectors: { ...image.vectors, ...patch.vectors } }
    this.images.set(id, next)
    this.changed()
    await this.save(next)
  }

  async removeDocument(documentId: string): Promise<void> {
    const ids = this.forDocument(documentId).map((image) => image.id)
    ids.forEach((id) => this.images.delete(id))
    if (ids.length > 0) this.changed()
    await this.wipe(ids)
  }

  async clear(): Promise<void> {
    this.images.clear()
    this.changed()
    await this.wipe(await this.storedIds())
  }

  get(id: string): LibraryImage | undefined {
    return this.images.get(id)
  }

  forDocument(documentId: string): LibraryImage[] {
    return [...this.images.values()].filter((image) => image.documentId === documentId)
  }

  // ---- ImageSource ---------------------------------------------------------

  async search(question: string, documentIds?: string[]): Promise<ImageHit[]> {
    const embedder = this.embedder
    if (!embedder) return []
    const candidates = [...this.images.values()].filter(
      (image) => image.vectors[embedder.space] && (!documentIds?.length || documentIds.includes(image.documentId)),
    )
    if (candidates.length === 0) return []
    const query = await embedder.embedText(question)
    return candidates
      .map((image) => ({ image, score: cosine(query, image.vectors[embedder.space]) }))
      .filter(({ score }) => score >= embedder.minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ image }) => ({ imageId: image.id, documentId: image.documentId, chunkIndex: image.chunkIndex }))
  }

  /** Reciprocal-rank fusion of "looks like the question" and "sits next to the evidence". */
  related(chunks: ChunkPosition[], hits: ImageHit[], limit: number): ImageRef[] {
    const scores = new Map<string, number>()
    const bump = (id: string, rank: number, weight: number) => scores.set(id, (scores.get(id) ?? 0) + weight / (60 + rank))
    hits.forEach((hit, rank) => bump(hit.imageId, rank, 1))
    chunks.forEach((chunk, rank) => {
      for (const image of this.images.values()) {
        if (image.documentId !== chunk.documentId) continue
        if (image.chunkIndex !== undefined && image.chunkIndex === chunk.chunkIndex) bump(image.id, rank, 1)
        // Sharing a page is weaker evidence, and only for the best passages.
        else if (rank < 3 && image.page && chunk.page && image.page >= chunk.page && image.page <= (chunk.pageEnd ?? chunk.page)) bump(image.id, rank, 0.5)
      }
    })
    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .flatMap(([id]) => {
        const image = this.images.get(id)
        return image
          ? [{ id, documentId: image.documentId, documentName: image.documentName, label: image.label, ...(image.page && { page: image.page }) }]
          : []
      })
  }

  async load(id: string): Promise<{ mimeType: string; dataBase64: string } | null> {
    const image = this.images.get(id)
    return image ? { mimeType: image.mimeType, dataBase64: await blobToBase64(image.blob) } : null
  }
}

let shared: ImageLibrary | null = null

export function getImageLibrary(): ImageLibrary {
  shared ??= new ImageLibrary(createImageBackend())
  return shared
}
