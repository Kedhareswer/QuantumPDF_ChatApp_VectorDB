import type { Message } from "@/lib/store"

export type Passage = NonNullable<NonNullable<Message["metadata"]>["retrievedChunks"]>[number]

const normalizeCitationToken = (value: string) =>
  value.toLowerCase().replace(/\s+/g, "").replace(/[.,[\]()"']/g, "")

const getCitationAlignedChunks = (message: Message): Passage[] => {
  const chunks = message.metadata?.retrievedChunks || []
  if (!chunks.length || message.role !== "assistant") return chunks

  const cited = Array.from(message.content.matchAll(/\[([^\]]+)\]/g))
    .map((m) => m[1]?.split(",")[0]?.trim())
    .filter(Boolean)
    .map((name) => normalizeCitationToken(name))

  if (!cited.length) return chunks

  const matched = chunks.filter((chunk) => {
    const source = normalizeCitationToken(chunk.source || "")
    const doc = normalizeCitationToken(chunk.documentName || "")
    return cited.some((c) => source.includes(c) || doc.includes(c) || c.includes(doc))
  })

  return matched.length > 0 ? matched : chunks
}

// Display order of the chunk panel; citation chip n points at entry n - 1.
export const getNumberedChunks = (message: Message): Passage[] =>
  [...getCitationAlignedChunks(message)].sort((a, b) => b.similarity - a.similarity)
