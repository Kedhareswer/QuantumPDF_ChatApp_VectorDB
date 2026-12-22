"use client"

/**
 * Embeddings that put pictures and questions in one space, so a picture can be
 * found by what it shows. Optional: pictures are also found by their
 * description and by their position in the document.
 *
 * "local" runs CLIP in this browser and needs no key. The others send pictures
 * to that provider.
 */
import { blobToBase64 } from "./image-library"

export type VisualProvider = "local" | "googleai" | "voyage" | "cohere"

export interface VisualEmbedder {
  /** Vectors are only comparable within one space. */
  readonly space: string
  /** Matches below this similarity are noise for this model. */
  readonly minScore: number
  embedText(text: string): Promise<Float32Array>
  embedImage(image: Blob): Promise<Float32Array>
}

export function normalize(values: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(values)
  const length = Math.hypot(...out)
  return length ? out.map((v) => v / length) : out
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200)
    throw new Error(`Image embedding failed (${response.status}). ${detail}`)
  }
  return response.json()
}

function toVector(value: unknown): Float32Array {
  if (!Array.isArray(value) || value.length === 0) throw new Error("The provider returned no image embedding")
  return normalize(value as number[])
}

const dataUrl = async (blob: Blob) => `data:${blob.type || "image/jpeg"};base64,${await blobToBase64(blob)}`

function googleEmbedder(apiKey: string): VisualEmbedder {
  const model = "gemini-embedding-2"
  const run = async (parts: unknown[]) => {
    const reply = (await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`,
      { "x-goog-api-key": apiKey },
      { model: `models/${model}`, content: { parts }, output_dimensionality: 768 },
    )) as { embedding?: { values?: number[] }; embeddings?: Array<{ values?: number[] }> }
    return toVector(reply.embedding?.values ?? reply.embeddings?.[0]?.values)
  }
  return {
    space: `googleai:${model}:768`,
    minScore: 0.25,
    embedText: (text) => run([{ text: `task: search result | query: ${text}` }]),
    embedImage: async (image) => run([{ inline_data: { mime_type: image.type || "image/jpeg", data: await blobToBase64(image) } }]),
  }
}

function voyageEmbedder(apiKey: string): VisualEmbedder {
  const model = "voyage-multimodal-3.5"
  const run = async (content: unknown, input_type: "query" | "document") => {
    const reply = (await post(
      "https://api.voyageai.com/v1/multimodalembeddings",
      { Authorization: `Bearer ${apiKey}` },
      { model, input_type, inputs: [{ content: [content] }] },
    )) as { data?: Array<{ embedding?: number[] }> }
    return toVector(reply.data?.[0]?.embedding)
  }
  return {
    space: `voyage:${model}:1024`,
    minScore: 0.2,
    embedText: (text) => run({ type: "text", text }, "query"),
    embedImage: async (image) => run({ type: "image_base64", image_base64: await dataUrl(image) }, "document"),
  }
}

function cohereEmbedder(apiKey: string): VisualEmbedder {
  const model = "embed-v4.0"
  const run = async (input: Record<string, unknown>) => {
    const reply = (await post(
      "https://api.cohere.com/v2/embed",
      { Authorization: `Bearer ${apiKey}` },
      { model, embedding_types: ["float"], output_dimension: 1024, ...input },
    )) as { embeddings?: { float?: number[][] } }
    return toVector(reply.embeddings?.float?.[0])
  }
  return {
    space: `cohere:${model}:1024`,
    minScore: 0.2,
    embedText: (text) => run({ input_type: "search_query", texts: [text] }),
    embedImage: async (image) => run({ input_type: "image", images: [await dataUrl(image)] }),
  }
}

/** Downloaded once by the browser, only after the user switches it on. */
export const LOCAL_MODEL_DOWNLOAD_MB = 154

let worker: Worker | null = null
let nextId = 0
const waiting = new Map<number, { resolve: (v: Float32Array) => void; reject: (e: Error) => void }>()

function failAll(message: string): void {
  waiting.forEach(({ reject }) => reject(new Error(message)))
  waiting.clear()
  worker?.terminate()
  worker = null
}

function askWorker(message: { text: string } | { image: Blob }): Promise<Float32Array> {
  if (!worker) {
    worker = new Worker("/clip-worker.js", { type: "module" })
    worker.onmessage = ({ data }: MessageEvent<{ id: number; vector?: Float32Array; error?: string }>) => {
      const request = waiting.get(data.id)
      waiting.delete(data.id)
      if (data.vector) request?.resolve(normalize(data.vector))
      else request?.reject(new Error(data.error ?? "The image model failed"))
    }
    worker.onerror = () => failAll("The image model could not be loaded. Check your connection and try again.")
  }
  const id = ++nextId
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    worker!.postMessage({ id, ...message })
  })
}

const localEmbedder: VisualEmbedder = {
  space: "local:clip-vit-base-patch32-q8:512",
  // Measured with this model: matching descriptions score 0.27-0.30, unrelated text up to 0.24.
  minScore: 0.245,
  embedText: (text) => askWorker({ text }),
  embedImage: (image) => askWorker({ image }),
}

export function createVisualEmbedder(provider: VisualProvider, apiKey = ""): VisualEmbedder | null {
  if (provider === "local") return typeof Worker === "undefined" ? null : localEmbedder
  if (!apiKey) return null
  if (provider === "googleai") return googleEmbedder(apiKey)
  if (provider === "voyage") return voyageEmbedder(apiKey)
  return cohereEmbedder(apiKey)
}
