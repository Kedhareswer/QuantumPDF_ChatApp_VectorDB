"use client"

import { AIClient, isAbortError } from "@/lib/ai-client"
import { describedImagePassage, describeImage, getImageLibrary, type LibraryImage } from "@/lib/image-library"
import type { RAGEngine } from "@/lib/rag-engine"
import { useAppStore, type Document } from "@/lib/store"
import { createVisualEmbedder } from "@/lib/visual-embed"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

export interface ImageJob {
  kind: "describe" | "match"
  done: number
  total: number
}

export interface ImageTools {
  images: LibraryImage[]
  job: ImageJob | null
  /** Pictures without an AI description. */
  undescribed: LibraryImage[]
  /** Pictures the chosen matching model has not seen; empty while matching is off. */
  unmatched: LibraryImage[]
  /** Matching is switched on but its key is missing. */
  needsKey: boolean
  describe: () => Promise<void>
  match: () => Promise<void>
  stop: () => void
}

const NO_IMAGES: LibraryImage[] = []

/**
 * Lives on the page, not in the panel: a running job survives switching tabs.
 * Nothing here starts by itself; both jobs send or download data, so the user starts them.
 */
export function useImageTools(ragEngine: RAGEngine, onDocumentChanged: (document: Document, from: number) => Promise<void>): ImageTools {
  const { aiConfig, pipeline, visualApiKey, addError } = useAppStore()
  const library = getImageLibrary()
  const images = useSyncExternalStore(library.subscribe, library.getSnapshot, () => NO_IMAGES)
  const [job, setJob] = useState<ImageJob | null>(null)
  const abort = useRef<AbortController | null>(null)

  const mode = pipeline.imageMatching
  const key = visualApiKey || (mode === "googleai" && aiConfig.provider === "googleai" ? aiConfig.apiKey : "")
  const embedder = useMemo(() => (mode === "off" ? null : createVisualEmbedder(mode, key)), [mode, key])

  useEffect(() => {
    library.setEmbedder(embedder)
    ragEngine.setImageSource(library)
  }, [embedder, library, ragEngine])

  const undescribed = images.filter((image) => !image.description)
  const unmatched = embedder ? images.filter((image) => !image.vectors[embedder.space]) : NO_IMAGES

  const run = async (kind: ImageJob["kind"], list: LibraryImage[], step: (image: LibraryImage, signal: AbortSignal) => Promise<void>) => {
    if (abort.current || list.length === 0) return
    const controller = new AbortController()
    abort.current = controller
    let done = 0
    setJob({ kind, done, total: list.length })
    try {
      for (const image of list) {
        controller.signal.throwIfAborted()
        // Removed while waiting its turn.
        if (!library.get(image.id)) continue
        await step(image, controller.signal)
        setJob({ kind, done: ++done, total: list.length })
      }
      addError({
        type: "success",
        title: kind === "describe" ? "Pictures described" : "Pictures ready to match",
        message: `${done} ${done === 1 ? "picture" : "pictures"} can now be found by what ${done === 1 ? "it shows" : "they show"}.`,
      })
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return
      addError({
        type: "error",
        title: kind === "describe" ? "Could not describe pictures" : "Could not prepare pictures",
        message: `${error instanceof Error ? error.message : "Unknown error"}${done > 0 ? ` (${done} of ${list.length} finished)` : ""}`,
      })
    } finally {
      abort.current = null
      setJob(null)
    }
  }

  const describe = () => {
    const client = new AIClient(aiConfig)
    return run("describe", undescribed, async (image, signal) => {
      const description = await describeImage(client, image, signal)
      if (!description) throw new Error("The model returned no description. Choose a model that can see images.")
      if (!library.get(image.id)) return
      // A picture uploaded on its own is cited by its file name alone.
      const section = image.page || image.label === image.documentName ? undefined : image.label
      const updated = await ragEngine.addPassages(image.documentId, [
        { content: describedImagePassage({ label: image.label, description }), page: image.page, section },
      ])
      const chunkIndex = updated.chunks.length - 1
      await library.update(image.id, { description, chunkIndex })
      await onDocumentChanged(updated as Document, chunkIndex)
    })
  }

  const match = () =>
    run("match", unmatched, async (image) => {
      if (!embedder) return
      await library.update(image.id, { vectors: { [embedder.space]: await embedder.embedImage(image.blob) } })
    })

  const stop = useCallback(() => abort.current?.abort(), [])

  return { images, job, undescribed, unmatched, needsKey: mode !== "off" && !embedder, describe, match, stop }
}
