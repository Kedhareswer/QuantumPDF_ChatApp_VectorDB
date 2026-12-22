"use client"

/**
 * Turns a picture uploaded on its own into a document. Its text is read by the
 * same OCR route as scanned PDFs, by wrapping the picture in a one-page PDF.
 */
import { buildChunks, type ChunkSizeOptions } from "./advanced-chunking"
import { dataUrlToBlob } from "./image-library"
import { readImageFile } from "./image-extractor"
import type { DocumentProcessingResult } from "./document-processor"
import type { ProcessingProgress } from "./pdf-document-processor"

/** A one-page PDF showing one JPEG, edge to edge. */
export function jpegToPdf(jpeg: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part
    parts.push(bytes)
    length += bytes.length
  }
  const object = (body: string, stream?: Uint8Array) => {
    offsets.push(length)
    push(`${offsets.length} 0 obj\n${body}\n`)
    if (stream) {
      push("stream\n")
      push(stream)
      push("\nendstream\n")
    }
    push("endobj\n")
  }
  const draw = encoder.encode(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`)
  push("%PDF-1.4\n")
  object("<< /Type /Catalog /Pages 2 0 R >>")
  object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)
  object(
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
    jpeg,
  )
  object(`<< /Length ${draw.length} >>`, draw)
  const xref = length
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`)
  offsets.forEach((offset) => push(`${String(offset).padStart(10, "0")} 00000 n \n`))
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

async function readText(pdf: Blob, name: string, ocrLanguage: string): Promise<string> {
  const form = new FormData()
  form.append("file", new File([pdf], `${name}.pdf`, { type: "application/pdf" }))
  form.append("enableOCR", "true")
  form.append("ocrLanguage", ocrLanguage)
  const response = await fetch("/api/pdf/extract", { method: "POST", body: form })
  const data = (await response.json()) as { success?: boolean; text?: string }
  return data.success ? (data.text ?? "").trim() : ""
}

export async function processImageFile(
  file: File,
  onProgress: (progress: ProcessingProgress) => void,
  options: { ocrLanguage: string; chunkSize: ChunkSizeOptions },
): Promise<DocumentProcessingResult> {
  const start = Date.now()
  onProgress({ stage: "Opening picture...", progress: 20, method: "Picture" })
  const image = { ...(await readImageFile(file, String(start))), caption: file.name }

  onProgress({ stage: "Reading text in the picture...", progress: 45, method: "OCR" })
  const warnings: string[] = []
  let text = ""
  try {
    const jpeg = new Uint8Array(await dataUrlToBlob(image.dataUrl).arrayBuffer())
    const pdf = new Blob([jpegToPdf(jpeg, image.width, image.height)], { type: "application/pdf" })
    text = await readText(pdf, file.name, options.ocrLanguage)
  } catch {
    warnings.push("Text in the picture could not be read")
  }

  // Always one passage for the picture itself, so it can be found by name and shown.
  const chunks = [`[Image: ${file.name}]${text ? `\n${text.slice(0, 800)}` : ""}`]
  if (text.length > 800) chunks.push(...buildChunks(text, file.name, undefined, undefined, { size: options.chunkSize }).chunks)

  return {
    text: text || chunks[0],
    chunks,
    metadata: {
      documentType: "image",
      title: file.name,
      format: "image",
      processingMethod: text ? "Picture (OCR)" : "Picture",
      extractionQuality: text ? "medium" : "low",
      fileSize: file.size,
      processingTime: Date.now() - start,
      warnings,
      wordCount: text ? text.split(/\s+/).length : 0,
      paragraphCount: 1,
      hasImages: true,
      multimodal: {
        images: [image],
        tables: [],
        equations: [],
        charts: [],
        summary: { imageCount: 1, tableCount: 0, equationCount: 0, chartCount: 0 },
      },
    },
  }
}
