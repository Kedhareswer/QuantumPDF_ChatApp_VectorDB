/**
 * What the source viewer shows for a citation: the text of the cited page (or
 * of the surrounding section, for files without pages), put back together
 * from the document's passages, with the cited passage marked.
 *
 * Original files are not kept, so this is the text that was read from the
 * page, not a picture of it.
 */

export interface SourceDocument {
  id: string
  name: string
  chunks: string[]
  chunkPages?: Array<number | null>
  chunkPageEnds?: Array<number | null>
  chunkSections?: Array<string | null>
}

export interface CitedPassage {
  content: string
  source: string
  documentId?: string
  documentName?: string
  page?: number
  pageEnd?: number
  section?: string
}

export interface SourcePage {
  /** File name. */
  title: string
  /** "Page 2", "Pages 2–3", a section name, or "". */
  place: string
  before: string
  /** The cited passage; empty when it could not be found in the text. */
  cited: string
  after: string
  /** Said under the heading when the view is not the plain case. */
  note?: string
}

/** Passages shown on each side of the cited one when a file has no pages. */
const NEIGHBOURS = 2
/** Longest run of text two neighbouring passages can share. */
const MAX_OVERLAP = 1200

const squash = (text: string) => text.replace(/\s+/g, " ").trim()

export const placeOf = ({ page, pageEnd, section }: Pick<CitedPassage, "page" | "pageEnd" | "section">): string =>
  page ? (pageEnd && pageEnd > page ? `Pages ${page}–${pageEnd}` : `Page ${page}`) : (section ?? "")

/** Characters at the start of `next` that repeat the end of `text` (passages overlap by a few sentences). */
function overlap(text: string, next: string): number {
  const limit = Math.min(text.length, next.length, MAX_OVERLAP)
  for (let size = limit; size >= 12; size--) {
    if (text.endsWith(next.slice(0, size))) return size
  }
  return 0
}

/** Join passages in reading order, without repeating what they share, and say where one of them lies. */
export function joinPassages(chunks: string[], marked: number): { text: string; start: number; end: number } {
  let text = ""
  let start = -1
  let end = -1
  chunks.forEach((chunk, index) => {
    const piece = chunk.trim()
    if (!piece) return
    const shared = overlap(text, piece)
    const gap = text && !shared ? "\n\n" : ""
    if (index === marked) start = text.length - shared + gap.length
    text += gap + piece.slice(shared)
    if (index === marked) end = text.length
  })
  return { text, start, end }
}

export function findDocument<T extends SourceDocument>(documents: T[], passage: CitedPassage): T | undefined {
  const name = passage.documentName || passage.source
  return documents.find((doc) => doc.id === passage.documentId) ?? documents.find((doc) => doc.name === name)
}

export function buildSourcePage(documents: SourceDocument[], passage: CitedPassage): SourcePage {
  const title = passage.documentName || passage.source
  const place = placeOf(passage)
  const doc = findDocument(documents, passage)
  if (!doc) {
    return { title, place, before: "", cited: passage.content.trim(), after: "", note: "This document was removed. Only the cited passage is left." }
  }

  const wanted = squash(passage.content)
  const citedIndex = doc.chunks.findIndex((chunk) => squash(chunk) === wanted)
  const first = passage.page
  const last = passage.pageEnd && passage.pageEnd > (first ?? 0) ? passage.pageEnd : first

  let indexes: number[]
  if (first && doc.chunkPages?.some((page) => page != null)) {
    indexes = doc.chunks.flatMap((_, index) => {
      const from = doc.chunkPages?.[index]
      if (from == null) return []
      const to = doc.chunkPageEnds?.[index] ?? from
      return from <= (last ?? first) && to >= first ? [index] : []
    })
    if (citedIndex >= 0 && !indexes.includes(citedIndex)) indexes = [...indexes, citedIndex].sort((a, b) => a - b)
  } else if (citedIndex >= 0) {
    const from = Math.max(0, citedIndex - NEIGHBOURS)
    indexes = doc.chunks.slice(from, citedIndex + NEIGHBOURS + 1).map((_, offset) => from + offset)
  } else {
    indexes = []
  }

  if (indexes.length === 0) {
    return { title: doc.name, place, before: "", cited: passage.content.trim(), after: "", note: "The text around this passage could not be found. Only the cited passage is shown." }
  }

  const { text, start, end } = joinPassages(indexes.map((index) => doc.chunks[index]), indexes.indexOf(citedIndex))
  if (start < 0) {
    return { title: doc.name, place, before: text, cited: "", after: "", note: "The cited passage could not be located in this text, so nothing is highlighted." }
  }
  return {
    title: doc.name,
    place,
    before: text.slice(0, start),
    cited: text.slice(start, end),
    after: text.slice(end),
    note: first ? undefined : "This file has no pages. The text around the passage is shown.",
  }
}
