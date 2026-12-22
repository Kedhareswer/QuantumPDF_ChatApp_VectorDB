"use client"

/**
 * Client-side PDF orchestrator.
 *
 * Text + OCR + page previews come from the server-side liteparse route
 * (/api/pdf/extract). Embedded images, tables, and equations are still
 * extracted client-side via PDF.js (the existing extractors), preserving the
 * multimodal panels. The result keeps the PDFProcessingResult shape the UI and
 * RAG pipeline already consume.
 */
import type { ExtractedImage, MultimodalMetadata } from "@/types/multimodal-types"
import { assessExtractionQuality, buildChunks, joinPages, type ChunkSizeOptions, type TextChunk } from "./advanced-chunking"
import { EquationExtractor } from "./equation-extractor"
import { PDFImageExtractor } from "./image-extractor"
import { loadPdfJs } from "./pdf-client"
import { PDFTableExtractor } from "./table-extractor"
import { logger } from "./logger"

/** Text is already extracted by then; images/tables/equations are best-effort. */
const MULTIMODAL_TIMEOUT_MS = 30_000

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export interface ProcessingProgress {
  stage: string
  progress: number
  details?: string
  method?: string
  currentPage?: number
  totalPages?: number
}

export interface PDFProcessingResult {
  text: string
  chunks: string[]
  advancedChunks?: TextChunk[]
  /** 1-based page each chunk starts on, aligned with `chunks`. */
  chunkPages?: Array<number | null>
  /** 1-based page each chunk ends on, aligned with `chunks`. */
  chunkPageEnds?: Array<number | null>
  metadata: {
    documentType: "pdf"
    title?: string
    pages: number
    processingMethod: string
    extractionQuality: "high" | "medium" | "low"
    fileSize: number
    processingTime: number
    successfulPages: number
    failedPages: number
    confidence: number
    warnings: string[]
    ocrUsed?: boolean
    ocrConfidence?: number
    multimodal?: MultimodalMetadata
  }
}

export interface PDFProcessorRunOptions {
  enableOCR?: boolean
  ocrLanguage?: string
  chunkSize?: ChunkSizeOptions
}

/**
 * Hosts cap request bodies (Vercel: 4.5 MB), so bigger files cannot reach the
 * extraction route at all. Their text is read in the browser instead.
 */
export const MAX_ROUTE_UPLOAD_BYTES = 4 * 1024 * 1024

/** Rebuild a page's text from PDF.js text items, keeping line breaks. */
export function joinTextItems(items: ReadonlyArray<{ str?: string; hasEOL?: boolean }>): string {
  return items
    .map((item) => (typeof item.str === "string" ? item.str + (item.hasEOL ? "\n" : "") : ""))
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

interface RouteResponse {
  success: boolean
  text?: string
  chunks?: string[]
  advancedChunks?: TextChunk[]
  chunkPages?: Array<number | null>
  chunkPageEnds?: Array<number | null>
  error?: string
  metadata?: {
    pages?: number
    successfulPages?: number
    failedPages?: number
    processingMethod?: string
    extractionQuality?: "high" | "medium" | "low" | "none"
    ocrUsed?: boolean
    confidence?: number
    warnings?: string[]
    previews?: ExtractedImage[]
  }
}

export class PdfDocumentProcessor {
  private aborted = false
  private imageExtractor: PDFImageExtractor | null = null
  private tableExtractor: PDFTableExtractor | null = null
  private equationExtractor: EquationExtractor | null = null

  abort(): void {
    this.aborted = true
  }

  async processFile(
    file: File,
    onProgress?: (progress: ProcessingProgress) => void,
    runOptions?: PDFProcessorRunOptions,
  ): Promise<PDFProcessingResult> {
    this.aborted = false
    const startTime = Date.now()
    const documentId = `${Date.now()}-${file.name}`

    onProgress?.({ stage: "Parsing document with liteparse...", progress: 10, method: "liteparse" })

    const route = await this.extract(file, runOptions ?? {}, onProgress)
    if (!route.success || !route.text) {
      throw new Error(route.error || "liteparse extraction returned no text")
    }

    const meta = route.metadata ?? {}
    const text = route.text
    const hasChunks = !!route.chunks && route.chunks.length > 0
    const chunks = hasChunks ? route.chunks! : [text]
    // Only trust page numbers that line up with the chunks they describe.
    const chunkPages = hasChunks && route.chunkPages?.length === chunks.length ? route.chunkPages : undefined
    const chunkPageEnds = chunkPages && route.chunkPageEnds?.length === chunks.length ? route.chunkPageEnds : undefined
    const warnings = [...(meta.warnings ?? [])]
    const previews = meta.previews ?? []

    onProgress?.({
      stage: "Extracting images, tables & equations...",
      progress: 55,
      method: "Multimodal Extraction",
    })

    let multimodal: MultimodalMetadata
    try {
      // Optional enrichment: never let it hold the upload hostage.
      multimodal = await withTimeout(
        this.extractMultimodal(file, documentId, previews, onProgress),
        MULTIMODAL_TIMEOUT_MS,
        "Image/table/equation extraction timed out",
      )
    } catch (error) {
      logger.warn("Multimodal extraction failed; continuing with text only:", error)
      warnings.push("Multimodal extraction failed; text is still available")
      multimodal = {
        images: previews,
        tables: [],
        equations: [],
        charts: [],
        summary: { imageCount: previews.length, tableCount: 0, equationCount: 0, chartCount: 0 },
      }
    }

    onProgress?.({ stage: "Finalizing...", progress: 95, method: meta.processingMethod })

    const quality = meta.extractionQuality && meta.extractionQuality !== "none" ? meta.extractionQuality : "low"

    return {
      text,
      chunks,
      advancedChunks: route.advancedChunks,
      chunkPages,
      chunkPageEnds,
      metadata: {
        documentType: "pdf",
        title: file.name,
        pages: meta.pages ?? 0,
        processingMethod: meta.processingMethod ?? "liteparse",
        extractionQuality: quality,
        fileSize: file.size,
        processingTime: Date.now() - startTime,
        successfulPages: meta.successfulPages ?? meta.pages ?? 0,
        failedPages: meta.failedPages ?? 0,
        confidence: meta.confidence ?? 90,
        warnings,
        ocrUsed: meta.ocrUsed ?? false,
        multimodal,
      },
    }
  }

  private async extract(
    file: File,
    options: PDFProcessorRunOptions,
    onProgress?: (progress: ProcessingProgress) => void,
  ): Promise<RouteResponse> {
    if (file.size <= MAX_ROUTE_UPLOAD_BYTES) {
      const result = await this.extractViaRoute(file, options)
      if (result !== "too-large") return result
    }
    onProgress?.({ stage: "Large file: reading it in your browser...", progress: 15, method: "pdf.js" })
    return this.extractInBrowser(file, options)
  }

  /** Text only: no OCR and no server previews, but no upload limit either. */
  private async extractInBrowser(file: File, options: PDFProcessorRunOptions): Promise<RouteResponse> {
    const pdfjs = await loadPdfJs()
    if (!pdfjs) return { success: false, error: "The PDF reader could not be loaded. Reload the page and try again." }
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0 }).promise
    try {
      const pageTexts: string[] = []
      for (let n = 1; n <= pdf.numPages; n++) {
        if (this.aborted) throw new Error("Processing was cancelled")
        const page = await pdf.getPage(n)
        const { items } = await page.getTextContent()
        pageTexts.push(joinTextItems(items))
        page.cleanup()
      }
      const { text, pageStarts } = joinPages(pageTexts)
      if (!text.trim()) {
        return {
          success: false,
          error: `This PDF has no selectable text, and scans over ${MAX_ROUTE_UPLOAD_BYTES / 1024 / 1024} MB can't be sent for OCR. Split it into smaller files and turn on OCR.`,
        }
      }
      const built = buildChunks(text, file.name, undefined, pageStarts, { size: options.chunkSize })
      return {
        success: true,
        text,
        chunks: built.chunks,
        advancedChunks: built.advancedChunks,
        chunkPages: built.chunkPages,
        chunkPageEnds: built.chunkPageEnds,
        metadata: {
          pages: pdf.numPages,
          successfulPages: pdf.numPages,
          failedPages: 0,
          processingMethod: "pdf.js (browser)",
          extractionQuality: assessExtractionQuality(text),
          ocrUsed: false,
          confidence: 80,
          warnings: options.enableOCR ? ["OCR was skipped: the file is too large to upload"] : [],
          previews: [],
        },
      }
    } finally {
      await pdf.destroy().catch(() => {})
    }
  }

  private async extractViaRoute(file: File, options: PDFProcessorRunOptions): Promise<RouteResponse | "too-large"> {
    const form = new FormData()
    form.append("file", file)
    form.append("enableOCR", String(!!options.enableOCR))
    if (options.ocrLanguage) form.append("ocrLanguage", options.ocrLanguage)
    if (options.chunkSize) form.append("chunkSize", JSON.stringify(options.chunkSize))

    const response = await fetch("/api/pdf/extract", { method: "POST", body: form })
    if (response.status === 413) return "too-large"
    const data = (await response.json().catch(() => null)) as RouteResponse | null

    if (!data) {
      return { success: false, error: `Extraction failed (HTTP ${response.status})` }
    }
    return data
  }

  private async extractMultimodal(
    file: File,
    documentId: string,
    previews: ExtractedImage[],
    onProgress?: (progress: ProcessingProgress) => void,
  ): Promise<MultimodalMetadata> {
    const pdfjs = await loadPdfJs()
    if (!pdfjs) {
      // PDF.js unavailable (e.g. SSR) — return liteparse previews only.
      return {
        images: previews,
        tables: [],
        equations: [],
        charts: [],
        summary: { imageCount: previews.length, tableCount: 0, equationCount: 0, chartCount: 0 },
      }
    }

    const buffer = await file.arrayBuffer()
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: true,
      stopAtErrors: false,
      verbosity: 0,
    }).promise

    try {
      if (!this.imageExtractor) {
        this.imageExtractor = new PDFImageExtractor({ maxPages: 3, quality: 0.85, scale: 1.4 })
      }
      if (!this.tableExtractor) this.tableExtractor = new PDFTableExtractor()
      if (!this.equationExtractor) this.equationExtractor = new EquationExtractor()

      const inline = await this.imageExtractor.extractInlineImages(
        pdf,
        documentId,
        { maxImages: 20, minWidth: 64, minHeight: 64, quality: 0.8 },
        (p) =>
          onProgress?.({
            stage: p.stage,
            progress: 60 + (p.processed / Math.max(p.total || 1, 1)) * 10,
            method: "Inline Image Extraction",
            currentPage: p.pageNumber,
            totalPages: p.total,
          }),
      )

      const tableResult = await this.tableExtractor.extractTablesFromText(
        pdf,
        documentId,
        { maxTables: 10, minRows: 2, minColumns: 2 },
        (p) =>
          onProgress?.({
            stage: p.stage,
            progress: 75 + (p.processed / Math.max(p.total || 1, 1)) * 5,
            method: "Table Extraction",
            currentPage: p.pageNumber,
            totalPages: p.total,
          }),
      )

      const equationResult = await this.equationExtractor.extractFromPDF(
        pdf,
        documentId,
        { maxEquations: 30, detectInline: true, detectBlock: true },
        (p) =>
          onProgress?.({
            stage: p.stage,
            progress: 85 + (p.processed / Math.max(p.total || 1, 1)) * 5,
            method: "Equation Extraction",
            currentPage: p.pageNumber,
            totalPages: p.total,
          }),
      )

      const images = [...previews, ...inline.images]
      return {
        images,
        tables: tableResult.tables,
        equations: equationResult.equations,
        charts: [],
        summary: {
          imageCount: images.length,
          tableCount: tableResult.tables.length,
          equationCount: equationResult.equations.length,
          chartCount: 0,
        },
      }
    } finally {
      try {
        await pdf.destroy()
      } catch {
        /* ignore cleanup errors */
      }
    }
  }
}
