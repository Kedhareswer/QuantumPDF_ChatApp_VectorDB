"use client"

import { DocumentProcessor, type DocumentProcessingResult } from "@/lib/document-processor"
import { count } from "@/lib/download"
import { processImageFile } from "@/lib/image-document"
import { PdfDocumentProcessor, type PDFProcessingResult, type ProcessingProgress } from "@/lib/pdf-document-processor"
import { useAppStore, type Document } from "@/lib/store"
import { extensionOf, IMAGE_EXTENSIONS, SUPPORTED_EXTENSIONS } from "@/lib/supported-formats"
import type { ExtractedImage } from "@/types/multimodal-types"
import { useCallback, useEffect, useRef, useState } from "react"

export const ACCEPTED_FILES = [".pdf", ...[...SUPPORTED_EXTENSIONS, ...IMAGE_EXTENSIONS].map((e) => `.${e}`)].join(",")

const isPdf = (file: File) => file.type === "application/pdf" || extensionOf(file.name) === "pdf"
const isImage = (file: File) => IMAGE_EXTENSIONS.includes(extensionOf(file.name))
const MB = 1024 * 1024

export interface QueueItem {
  id: string
  name: string
  /** "waiting": read, and will be indexed once a provider is connected. */
  status: "queued" | "working" | "waiting" | "failed"
  stage: string
  percent: number
  error?: string
  /** False when another try cannot help: a wrong type, an empty file, one that is too big. */
  retryable?: boolean
}

interface Work {
  file: File
  cancelled: boolean
  /** Read, and held until a provider is connected. */
  waiting?: boolean
  read?: { document: Document; images: ExtractedImage[]; warnings: string[] }
}

type AddDocument = (document: Document, images: ExtractedImage[], onProgress: (stage: string, percent: number) => void) => Promise<void>

export interface DocumentQueue {
  items: QueueItem[]
  /** Also read scanned pages inside PDFs that have some text. */
  readScans: boolean
  setReadScans: (on: boolean) => void
  add: (files: Iterable<File>) => void
  retry: (id: string) => void
  /** Stop a file that is being read, or take a finished entry off the list. */
  remove: (id: string) => void
}

function problemWith(file: File): string | null {
  if (!isPdf(file) && !isImage(file) && !SUPPORTED_EXTENSIONS.includes(extensionOf(file.name))) return "This file type can't be read. Use PDF, Word, slides, spreadsheets, EPUB, CSV or pictures."
  if (file.size === 0) return "This file is empty."
  const limit = isPdf(file) ? 100 : 50
  return file.size > limit * MB ? `This file is over ${limit} MB.` : null
}

/** Reads files one after another. It lives on the page, so closing a panel never stops it. */
export function useDocumentQueue(ready: boolean, addDocument: AddDocument): DocumentQueue {
  const { pipeline, addError } = useAppStore()
  const [items, setItems] = useState<QueueItem[]>([])
  const [readScans, setReadScans] = useState(false)
  const work = useRef(new Map<string, Work>())
  const order = useRef<string[]>([])
  const running = useRef(false)
  const current = useRef<string | null>(null)
  const pdf = useRef<PdfDocumentProcessor | null>(null)
  const other = useRef<DocumentProcessor | null>(null)
  const latest = useRef({ ready, addDocument, pipeline, readScans })
  useEffect(() => {
    latest.current = { ready, addDocument, pipeline, readScans }
  })

  const update = useCallback((id: string, partial: Partial<QueueItem>) => {
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...partial } : item)))
  }, [])
  const drop = useCallback((id: string) => {
    work.current.delete(id)
    setItems((list) => list.filter((item) => item.id !== id))
  }, [])

  const read = useCallback(async (id: string, { file }: Work): Promise<NonNullable<Work["read"]>> => {
    const { pipeline: settings, readScans: scans } = latest.current
    const chunkSize = { maxChunkSize: settings.chunkSize, overlap: settings.chunkOverlap }
    // Reading is the first 60% of the bar, indexing the rest.
    const onProgress = ({ stage, progress }: ProcessingProgress) => update(id, { stage: stage.replace(/\.+$/, ""), percent: Math.round(progress * 0.6) })
    const readPdf = (enableOCR: boolean) => {
      pdf.current ??= new PdfDocumentProcessor()
      return pdf.current.processFile(file, onProgress, { enableOCR, ocrLanguage: settings.ocrLanguage, chunkSize })
    }

    let result: PDFProcessingResult | DocumentProcessingResult
    if (isPdf(file)) {
      try {
        result = await readPdf(scans)
      } catch (error) {
        if (scans || work.current.get(id)?.cancelled) throw error
        // Usually a scan: there is no text until the pages are recognised.
        update(id, { stage: "No text found. Reading it as a scan", percent: 10 })
        result = await readPdf(true)
      }
    } else if (isImage(file)) {
      result = await processImageFile(file, onProgress, { ocrLanguage: settings.ocrLanguage, chunkSize })
    } else {
      other.current ??= new DocumentProcessor()
      result = await other.current.processFile(file, onProgress, chunkSize)
    }
    if (!result.text.trim() || !result.chunks.length) throw new Error("No text was found in this file.")

    const { multimodal, warnings, ...metadata } = result.metadata
    return {
      warnings: warnings ?? [],
      images: multimodal?.images.filter((image) => image.type !== "page-preview") ?? [],
      document: {
        id: `${Date.now()}`,
        name: file.name,
        content: result.text,
        chunks: result.chunks,
        chunkPages: "chunkPages" in result ? result.chunkPages : undefined,
        chunkPageEnds: "chunkPageEnds" in result ? result.chunkPageEnds : undefined,
        chunkSections: "chunkSections" in result ? result.chunkSections : undefined,
        embeddings: [],
        uploadedAt: new Date(),
        metadata: {
          ...metadata,
          warnings: warnings ?? [],
          // The pictures themselves go to the image library, not into every saved copy of the document.
          ...(multimodal && { multimodal: { ...multimodal, images: [] } }),
          fileSize: file.size,
          ...("advancedChunks" in result && result.advancedChunks && { advancedChunks: result.advancedChunks }),
        } as Document["metadata"],
      },
    }
  }, [update])

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    try {
      for (;;) {
        const held = latest.current.ready ? [...work.current].find(([, job]) => job.waiting)?.[0] : undefined
        const id = order.current.shift() ?? held
        if (!id) return
        current.current = id
        const job = work.current.get(id)
        if (!job || job.cancelled) continue
        try {
          if (!job.read) {
            update(id, { status: "working", stage: "Opening", percent: 2, error: undefined })
            job.read = await read(id, job)
          }
          if (job.cancelled) continue
          if (!latest.current.ready) {
            job.waiting = true
            update(id, { status: "waiting", percent: 60 })
            continue
          }
          job.waiting = false
          update(id, { status: "working", stage: "Indexing", percent: 60 })
          await latest.current.addDocument(job.read.document, job.read.images, (stage, percent) => update(id, { stage, percent: 60 + Math.round(percent * 0.4) }))
          const { document, warnings } = job.read
          const pages = (document.metadata as { pages?: number } | undefined)?.pages
          addError({
            type: warnings.length ? "warning" : "success",
            title: `${document.name} added`,
            message: warnings.length ? warnings.join(". ") : `${pages ? `${count(pages, "page")}, ` : ""}${count(document.chunks.length, "passage")} ready to search.`,
          })
          drop(id)
        } catch (error) {
          if (job.cancelled) continue
          console.error(`Could not add ${job.file.name}:`, error)
          update(id, { status: "failed", retryable: true, error: error instanceof Error ? error.message : "This file could not be read." })
        }
      }
    } finally {
      running.current = false
      current.current = null
    }
  }, [addError, drop, read, update])

  // Files that were read before a provider was connected are indexed as soon as it is.
  useEffect(() => {
    if (ready) void run()
  }, [ready, run])

  const add = useCallback((files: Iterable<File>) => {
    const added = [...files].map((file) => {
      const id = crypto.randomUUID()
      const error = problemWith(file)
      work.current.set(id, { file, cancelled: false })
      if (!error) order.current.push(id)
      return { id, name: file.name, status: error ? "failed" : "queued", stage: "Waiting for its turn", percent: 0, ...(error && { error }) } as QueueItem
    })
    setItems((list) => [...list, ...added])
    void run()
  }, [run])

  const retry = useCallback((id: string) => {
    const job = work.current.get(id)
    if (!job) return
    update(id, { status: "queued", stage: "Waiting for its turn", percent: 0, error: undefined })
    order.current.push(id)
    void run()
  }, [run, update])

  const remove = useCallback((id: string) => {
    const job = work.current.get(id)
    if (job) job.cancelled = true
    order.current = order.current.filter((other) => other !== id)
    if (current.current === id) {
      pdf.current?.abort()
      other.current?.abort()
    }
    drop(id)
  }, [drop])

  return { items, readScans, setReadScans, add, retry, remove }
}
