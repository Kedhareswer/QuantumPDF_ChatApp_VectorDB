import { count, download, today } from "@/lib/download"
import type { Document } from "@/lib/store"

/**
 * Produces collision-free, traversal-safe ZIP entry names from document names.
 */
export function buildSafeZipEntryNames(docs: ReadonlyArray<{ name?: string }>): string[] {
  const used = new Set<string>()
  return docs.map((doc) => {
    const rawName = String(doc.name ?? "document")
    const leaf = rawName.split(/[\\/]/).pop() ?? "document"
    const withoutControls = leaf.replace(/[\x00-\x1f\x7f]/g, "")
    const withoutExt = withoutControls.replace(/\.[^.]+$/, "")
    const safeBase = withoutExt
      .replace(/[<>:"|?*]/g, "_")
      .replace(/^\.+/, "")
      .trim() || "document"

    let candidate = `${safeBase}_extracted.txt`
    let suffix = 2
    while (used.has(candidate.toLowerCase())) {
      candidate = `${safeBase}_${suffix}_extracted.txt`
      suffix++
    }
    used.add(candidate.toLowerCase())
    return candidate
  })
}

const baseName = (doc: Document) => doc.name.replace(/\.[^.]+$/, "")
const asData = ({ id, name, uploadedAt, content, chunks, metadata }: Document) => ({ id, name, uploadedAt, content, chunks, metadata })

export function exportDocument(doc: Document, format: "text" | "passages" | "json"): void {
  if (format === "text") download(`${baseName(doc)}.txt`, doc.content)
  else if (format === "json") download(`${baseName(doc)}.json`, JSON.stringify(asData(doc), null, 2), "application/json")
  else {
    const passages = doc.chunks.map((chunk, i) => {
      const page = doc.chunkPages?.[i]
      return `## Passage ${i + 1}${page ? `, page ${page}` : ""}\n\n${chunk}\n`
    })
    download(`${baseName(doc)}-passages.md`, `# ${doc.name}\n\n${passages.join("\n")}`, "text/markdown")
  }
}

export async function exportLibrary(documents: Document[], format: "zip" | "markdown" | "json"): Promise<void> {
  const name = `quantum-pdf-library-${today()}`
  if (format === "json") {
    download(`${name}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), documents: documents.map(asData) }, null, 2), "application/json")
  } else if (format === "markdown") {
    const body = documents.map((doc) => `# ${doc.name}\n\n${doc.content}\n`).join("\n---\n\n")
    download(`${name}.md`, `${count(documents.length, "document")}, saved ${new Date().toLocaleString()}\n\n---\n\n${body}`, "text/markdown")
  } else {
    const { default: JSZip } = await import("jszip")
    const zip = new JSZip()
    const names = buildSafeZipEntryNames(documents)
    documents.forEach((doc, i) => zip.file(names[i], doc.content || ""))
    download(`${name}.zip`, await zip.generateAsync({ type: "blob" }))
  }
}
