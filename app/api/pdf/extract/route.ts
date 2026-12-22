import { type NextRequest, NextResponse } from "next/server"
import { extractPdf } from "@/lib/liteparse-client"
import { logger } from "@/lib/logger"
import { sanitizePipelineSettings } from "@/lib/pipeline-settings"
import { guardRoute } from "@/lib/route-guard"

export const runtime = "nodejs"
export const maxDuration = 60

function readChunkSize(raw: FormDataEntryValue | null): { maxChunkSize?: unknown; overlap?: unknown } | null {
  if (typeof raw !== "string") return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === "object" && parsed !== null ? parsed : null
  } catch {
    return null
  }
}

export async function POST(request: NextRequest) {
  const startTime = Date.now()
  const blocked = guardRoute(request, { name: "pdf-extract", perMinute: 20 })
  if (blocked) return NextResponse.json({ success: false, error: blocked.error }, { status: blocked.status })
  try {
    const formData = await request.formData()
    // Accept "file" (new) or "pdf" (legacy) field names.
    const file = formData.get("file") ?? formData.get("pdf")

    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, error: "No PDF file provided" }, { status: 400 })
    }

    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
    if (!isPdf) {
      return NextResponse.json({ success: false, error: "File must be a PDF" }, { status: 400 })
    }

    if (file.size > 100 * 1024 * 1024) {
      return NextResponse.json({ success: false, error: "File size exceeds 100MB limit" }, { status: 400 })
    }

    const enableOCR = formData.get("enableOCR") === "true"
    const bytes = new Uint8Array(await file.arrayBuffer())

    // Clamped to the same limits as the settings panel.
    const size = readChunkSize(formData.get("chunkSize"))
    const { ocrLanguage, chunkSize, chunkOverlap } = sanitizePipelineSettings({
      ocrLanguage: formData.get("ocrLanguage") ?? undefined,
      chunkSize: size?.maxChunkSize,
      chunkOverlap: size?.overlap,
    })

    const extraction = await extractPdf(bytes, {
      enableOCR,
      ocrLanguage,
      chunkSize: { maxChunkSize: chunkSize, overlap: chunkOverlap },
      fileName: file.name,
      capturePreviews: true,
    })

    if (!extraction.text) {
      return NextResponse.json(
        {
          success: false,
          error:
            "No extractable text found. The PDF may be scanned or image-based — enable OCR and try again.",
          metadata: {
            pages: extraction.pages,
            processingMethod: extraction.processingMethod,
            processingTime: Date.now() - startTime,
            warnings: extraction.warnings,
          },
        },
        { status: 422 },
      )
    }

    return NextResponse.json({
      success: true,
      text: extraction.text,
      chunks: extraction.chunks,
      advancedChunks: extraction.advancedChunks,
      chunkPages: extraction.chunkPages,
      chunkPageEnds: extraction.chunkPageEnds,
      metadata: {
        pages: extraction.pages,
        successfulPages: extraction.pages,
        failedPages: 0,
        processingMethod: extraction.processingMethod,
        extractionQuality: extraction.extractionQuality,
        ocrUsed: extraction.ocrUsed,
        confidence: extraction.processingMethod === "liteparse" ? 95 : 70,
        warnings: extraction.warnings,
        fileSize: file.size,
        processingTime: Date.now() - startTime,
        previews: extraction.previews,
      },
    })
  } catch (error) {
    logger.error("PDF extract route error:", error)
    const message = error instanceof Error ? error.message : "Unknown error"
    if (/invalid pdf|not a pdf/i.test(message)) {
      return NextResponse.json({ success: false, error: "This file is not a valid PDF. It may be damaged." }, { status: 422 })
    }
    return NextResponse.json(
      {
        success: false,
        error: `Server processing failed: ${message}`,
      },
      { status: 500 },
    )
  }
}
