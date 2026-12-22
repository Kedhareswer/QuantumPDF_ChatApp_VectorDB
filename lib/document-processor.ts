"use client"

/**
 * Client-side orchestrator for every non-PDF document.
 *
 * Text comes from anydoc's wasm build, running in this tab — Word,
 * PowerPoint, Excel, OpenDocument, RTF, EPUB and CSV/TSV. Pictures come from
 * the zip container most of these formats are. PDFs go through PdfDocumentProcessor.
 */
import type { MultimodalMetadata } from "@/types/multimodal-types"
import { findMarkdownHeadings, sectionAtOffset, type ChunkSizeOptions, type TextChunk } from "./advanced-chunking"
import { extractDocument } from "./anydoc-client"
import { extensionOf } from "./supported-formats"
import { extractZipImages } from "./image-extractor"
import { logger } from "./logger"

// One progress shape across both pipelines — unified-pdf-processor.tsx feeds
// this processor's callback into the PDF one's type, so they must not diverge.
import type { ProcessingProgress } from "./pdf-document-processor"
export type { ProcessingProgress }

export interface DocumentProcessingResult {
  text: string
  chunks: string[]
  /**
   * Aligned index-for-index with `chunks`: the nearest Markdown heading at or
   * before each chunk (sheet name for spreadsheets, heading for Word/ODT/EPUB),
   * null when there is none.
   */
  chunkSections?: Array<string | null>
  advancedChunks?: TextChunk[]
  metadata: {
    documentType: string
    title: string
    format: string
    processingMethod: string
    extractionQuality: "high" | "medium" | "low"
    fileSize: number
    processingTime: number
    warnings: string[]
    wordCount: number
    paragraphCount: number
    hasImages: boolean
    multimodal?: MultimodalMetadata
  }
}

/** Formats that are zip files with their pictures inside. */
const ZIP_EXTENSIONS = ["docx", "docm", "pptx", "xlsx", "xlsm", "epub", "odt", "odp", "ods"]
const IMAGE_TIME_LIMIT_MS = 20_000

export class DocumentProcessor {
  private aborted = false

  abort(): void {
    this.aborted = true
  }

  async processFile(
    file: File,
    onProgress?: (progress: ProcessingProgress) => void,
    chunkSize?: ChunkSizeOptions,
  ): Promise<DocumentProcessingResult> {
    this.aborted = false
    const startTime = Date.now()
    const ext = extensionOf(file.name)

    onProgress?.({ stage: "Parsing document with anydoc...", progress: 15, method: "anydoc" })

    // Read the file once: File.arrayBuffer() re-reads the blob on every call,
    // so a second read would cost another full copy of a 50MB upload.
    const buffer = await file.arrayBuffer()
    const extraction = await extractDocument(new Uint8Array(buffer), { fileName: file.name, chunkSize })

    const warnings = [...extraction.warnings]
    const hasChunks = extraction.chunks.length > 0
    const chunks = hasChunks ? extraction.chunks : [extraction.text]
    // Keep chunkSections aligned with whichever `chunks` array we return: the
    // whole-text fallback is one chunk starting at offset 0.
    const chunkSections =
      hasChunks && extraction.chunkSections.length === chunks.length
        ? extraction.chunkSections
        : hasChunks
          ? chunks.map(() => null)
          : [sectionAtOffset(findMarkdownHeadings(extraction.text), 0)]

    onProgress?.({ stage: "Extracting embedded images...", progress: 75, method: "Image Extraction" })

    let multimodal: MultimodalMetadata | undefined
    if (!this.aborted && ZIP_EXTENSIONS.includes(ext)) {
      try {
        multimodal = await this.extractImages(buffer, `${file.name}-${startTime}`)
      } catch (error) {
        logger.warn("Image extraction failed; continuing with text only:", error)
        warnings.push("Image extraction failed; text is still available")
      }
    }

    const processingMethod = `anydoc-wasm (${extraction.format.toUpperCase()})`
    onProgress?.({ stage: "Finalizing...", progress: 95, method: processingMethod })

    return {
      text: extraction.text,
      chunks,
      chunkSections,
      advancedChunks: extraction.advancedChunks,
      metadata: {
        documentType: extraction.format,
        title: file.name,
        format: extraction.format,
        processingMethod,
        extractionQuality: extraction.extractionQuality === "none" ? "low" : extraction.extractionQuality,
        fileSize: file.size,
        processingTime: Date.now() - startTime,
        warnings,
        wordCount: extraction.wordCount,
        paragraphCount: extraction.paragraphCount,
        hasImages: (multimodal?.summary.imageCount ?? 0) > 0,
        multimodal,
      },
    }
  }

  private async extractImages(buffer: ArrayBuffer, documentId: string): Promise<MultimodalMetadata | undefined> {
    const images = await extractZipImages(buffer, documentId, Date.now() + IMAGE_TIME_LIMIT_MS)
    if (images.length === 0) return undefined

    return {
      images,
      tables: [],
      equations: [],
      charts: [],
      summary: {
        imageCount: images.length,
        tableCount: 0,
        equationCount: 0,
        chartCount: 0,
      },
    }
  }
}
