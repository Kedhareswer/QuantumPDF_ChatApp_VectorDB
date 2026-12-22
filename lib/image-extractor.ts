"use client"

/**
 * Pulls the pictures out of documents, in the browser.
 *
 * PDF: embedded bitmaps via PDF.js, plus a rendered page for captioned figures
 * drawn as vectors (most charts), which have no bitmap to extract.
 * DOCX / PPTX / XLSX / EPUB: the image files inside the zip container, with
 * their alt text and slide number where the format records them.
 */
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist"
import type { ExtractedImage } from "@/types/multimodal-types"
import { logger } from "./logger"

/** Longest side of a stored image: enough to read chart labels, small enough to send. */
export const MAX_IMAGE_SIDE = 1536
const MAX_IMAGES = 30
/** Rules, bullets and icons are smaller or thinner than this. */
const MIN_SIDE = 96
const MAX_ASPECT = 12

export function isUsefulSize(width: number, height: number): boolean {
  return Math.min(width, height) >= MIN_SIDE && Math.max(width, height) / Math.min(width, height) <= MAX_ASPECT
}

/** "Figure 3: Revenue by region" lines on a page, in reading order. */
export function findCaptions(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(fig(ure)?\.?|chart|graph|diagram|image|exhibit)\s*[0-9IVX]+([.\-][0-9]+)*\b\s*[.:|–—-]?\s*\S/i.test(line) && line.length <= 300)
}

/** Draw onto white (transparent PNGs turn black as JPEG) at no more than MAX_IMAGE_SIDE. */
export function toJpeg(source: CanvasImageSource, width: number, height: number): { dataUrl: string; width: number; height: number } | null {
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext("2d")
  if (!context) return null
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const result = { dataUrl: canvas.toDataURL("image/jpeg", 0.85), width: canvas.width, height: canvas.height }
  canvas.width = 0
  canvas.height = 0
  return result
}

function extracted(
  documentId: string,
  index: number,
  picture: { dataUrl: string; width: number; height: number },
  details: Pick<ExtractedImage, "pageNumber" | "caption" | "altText" | "type" | "source">,
): ExtractedImage {
  return {
    id: `${documentId}-image-${index}`,
    documentId,
    mimeType: "image/jpeg",
    extractedAt: new Date(),
    ...picture,
    ...details,
  }
}

// ---- PDF -------------------------------------------------------------------

/** Decoded image as PDF.js hands it over: a bitmap, or raw pixels in one of three layouts. */
interface PdfImage {
  width: number
  height: number
  bitmap?: ImageBitmap
  data?: Uint8Array | Uint8ClampedArray
  kind?: number
}

/** Expand PDF.js pixel data (1-bit grey, RGB or RGBA) to RGBA. */
export function toRgba(image: Pick<PdfImage, "width" | "height" | "data" | "kind">): Uint8ClampedArray<ArrayBuffer> | null {
  const { width, height, data, kind } = image
  if (!data) return null
  const out = new Uint8ClampedArray(width * height * 4)
  if (kind === 3) {
    out.set(data.subarray(0, out.length))
  } else if (kind === 2) {
    for (let i = 0, j = 0; j < out.length; i += 3, j += 4) {
      out[j] = data[i]
      out[j + 1] = data[i + 1]
      out[j + 2] = data[i + 2]
      out[j + 3] = 255
    }
  } else if (kind === 1) {
    const rowBytes = (width + 7) >> 3
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1
        const j = (y * width + x) * 4
        out[j] = out[j + 1] = out[j + 2] = bit * 255
        out[j + 3] = 255
      }
    }
  } else return null
  return out
}

function decodePdfImage(image: PdfImage): { dataUrl: string; width: number; height: number } | null {
  if (image.bitmap) return toJpeg(image.bitmap, image.width, image.height)
  const pixels = toRgba(image)
  if (!pixels) return null
  const canvas = document.createElement("canvas")
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext("2d")?.putImageData(new ImageData(pixels, image.width, image.height), 0, 0)
  return toJpeg(canvas, image.width, image.height)
}

/** Objects arrive from the PDF.js worker asynchronously; one that never does must not hang us. */
function getPdfObject(page: PDFPageProxy, id: string): Promise<PdfImage | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 5000)
    // Ids starting with "g_" are shared between pages.
    const store = id.startsWith("g_") ? page.commonObjs : page.objs
    store.get(id, (value: unknown) => {
      clearTimeout(timer)
      resolve(value && typeof value === "object" && "width" in value ? (value as PdfImage) : null)
    })
  })
}

async function renderPage(page: PDFPageProxy): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: MAX_IMAGE_SIDE / Math.max(base.width, base.height) })
  const canvas = document.createElement("canvas")
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  await page.render({ canvas, viewport }).promise
  return toJpeg(canvas, canvas.width, canvas.height)
}

export interface PdfImageOps {
  paintImageXObject: number
  paintInlineImageXObject: number
}

export async function extractPdfImages(
  pdf: PDFDocumentProxy,
  ops: PdfImageOps,
  documentId: string,
  /** Stop here and keep what was found; big PDFs must not hold the upload up. */
  deadline: number,
  onProgress?: (page: number, total: number) => void,
): Promise<ExtractedImage[]> {
  const images: ExtractedImage[] = []
  const seen = new Set<string>()

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    if (images.length >= MAX_IMAGES || Date.now() > deadline) break
    onProgress?.(pageNumber, pdf.numPages)
    try {
      const page = await pdf.getPage(pageNumber)
      const list = await page.getOperatorList()
      const { items } = await page.getTextContent()
      const captions = findCaptions(
        items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""),
      )
      let found = 0
      for (let i = 0; i < list.fnArray.length && images.length < MAX_IMAGES; i++) {
        const op = list.fnArray[i]
        const arg: unknown = list.argsArray[i]?.[0]
        let source: PdfImage | null = null
        if (op === ops.paintImageXObject && typeof arg === "string") {
          // The same object again is a logo or background, not a new figure.
          if (seen.has(arg)) continue
          seen.add(arg)
          source = await getPdfObject(page, arg)
        } else if (op === ops.paintInlineImageXObject && arg && typeof arg === "object") {
          source = arg as PdfImage
        }
        if (!source || !isUsefulSize(source.width, source.height)) continue
        const picture = decodePdfImage(source)
        if (!picture) continue
        images.push(
          extracted(documentId, images.length, picture, {
            pageNumber,
            caption: captions[found],
            type: "inline-image",
            source: "pdf",
          }),
        )
        found++
      }
      if (found === 0 && captions.length > 0 && images.length < MAX_IMAGES) {
        const picture = await renderPage(page)
        if (picture) {
          images.push(
            extracted(documentId, images.length, picture, {
              pageNumber,
              caption: captions.join(" · ").slice(0, 300),
              type: "figure",
              source: "pdf",
            }),
          )
        }
      }
      page.cleanup()
    } catch (error) {
      logger.warn(`Reading images on page ${pageNumber} failed:`, error)
    }
  }
  return images
}

// ---- zip containers --------------------------------------------------------

const MEDIA_PATH = /^(word|ppt|xl)\/media\/|^(?!.*\/thumbnail).*\.(png|jpe?g|gif|webp|svg)$/i
const DRAWABLE: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml",
}

function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
}

/**
 * Media file -> alt text for one OOXML part, joining its drawings
 * (`descr` + `r:embed`) with its relationships file.
 */
export function readOoxmlPictures(partXml: string, relsXml: string): Map<string, string> {
  const targets = new Map<string, string>()
  for (const [tag] of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(tag)?.[1]
    const target = /\bTarget="([^"]+)"/.exec(tag)?.[1]
    if (id && target && /media\//.test(target)) targets.set(id, target.split("/").pop()!)
  }
  const pictures = new Map<string, string>()
  for (const [block] of partXml.matchAll(/<(w:drawing|p:pic|xdr:pic)\b[\s\S]*?<\/\1>/g)) {
    const alt = decodeXml(/<(?:wp:docPr|p:cNvPr|xdr:cNvPr)\b[^>]*\bdescr="([^"]*)"/.exec(block)?.[1] ?? "").trim()
    for (const [, id] of block.matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"/g)) {
      const file = targets.get(id)
      if (file && !pictures.has(file)) pictures.set(file, alt)
    }
  }
  return pictures
}

async function loadPicture(blob: Blob): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    if (!isUsefulSize(img.naturalWidth, img.naturalHeight)) return null
    return toJpeg(img, img.naturalWidth, img.naturalHeight)
  } catch {
    return null // Corrupt, or a format this browser cannot draw.
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function extractZipImages(buffer: ArrayBuffer, documentId: string, deadline: number): Promise<ExtractedImage[]> {
  const JSZip = (await import("jszip")).default
  const zip = await JSZip.loadAsync(buffer)
  const names = Object.keys(zip.files)

  const altText = new Map<string, string>()
  const slides = new Map<string, number>()
  for (const name of names) {
    const part = /^(.*\/)([^/]+\.xml)$/.exec(name)
    const rels = part && zip.files[`${part[1]}_rels/${part[2]}.rels`]
    if (!part || !rels || !/^(word\/document|ppt\/slides\/slide\d+|xl\/drawings\/drawing\d+)\.xml$/.test(name)) continue
    const slide = Number(/slide(\d+)\.xml$/.exec(name)?.[1]) || undefined
    for (const [file, alt] of readOoxmlPictures(await zip.files[name].async("string"), await rels.async("string"))) {
      if (alt && !altText.has(file)) altText.set(file, alt)
      if (slide && !slides.has(file)) slides.set(file, slide)
    }
  }

  const images: ExtractedImage[] = []
  const media = names
    .filter((name) => !zip.files[name].dir && MEDIA_PATH.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  for (const name of media) {
    if (images.length >= MAX_IMAGES || Date.now() > deadline) break
    const file = name.split("/").pop()!
    const mime = DRAWABLE[file.split(".").pop()!.toLowerCase()]
    if (!mime) continue // EMF/WMF: browsers cannot draw them.
    const picture = await loadPicture(new Blob([await zip.files[name].async("arraybuffer")], { type: mime }))
    if (!picture) continue
    const slide = slides.get(file)
    images.push(
      extracted(documentId, images.length, picture, {
        caption: slide ? `Slide ${slide}` : undefined,
        altText: altText.get(file),
        type: "inline-image",
        source: name.startsWith("xl/") ? "spreadsheet" : "docx",
      }),
    )
  }
  return images
}

/** A picture uploaded on its own. */
export async function readImageFile(file: File, documentId: string): Promise<ExtractedImage> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const picture = toJpeg(img, img.naturalWidth, img.naturalHeight)
    if (!picture) throw new Error("canvas unavailable")
    return extracted(documentId, 0, picture, { type: "inline-image", source: "ocr" })
  } catch {
    throw new Error("This image could not be opened. Try saving it as PNG or JPEG.")
  } finally {
    URL.revokeObjectURL(url)
  }
}
