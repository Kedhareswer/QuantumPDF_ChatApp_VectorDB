import { describe, expect, it } from "vitest"
import { buildSourcePage, joinPassages, placeOf, type SourceDocument } from "@/lib/source-page"

const A = "Shipping is free for orders above fifty euros. Returns are accepted within thirty days."
const B = "Returns are accepted within thirty days. The warranty lasts 24 months from purchase."
const C = "Claims need the original receipt and the serial number."

const pdf: SourceDocument = { id: "d1", name: "handbook.pdf", chunks: [A, B, C, "Appendix on page three."], chunkPages: [1, 2, 2, 3], chunkPageEnds: [2, 2, 2, 3] }
const cite = (content: string, extra = {}) => ({ content, source: "handbook.pdf", documentId: "d1", documentName: "handbook.pdf", ...extra })

describe("joinPassages", () => {
  it("does not repeat what two passages share, and marks the whole cited passage", () => {
    const { text, start, end } = joinPassages([A, B, C], 1)
    expect(text.match(/Returns are accepted/g)).toHaveLength(1)
    expect(text.slice(start, end)).toBe(B)
    expect(text.endsWith(`\n\n${C}`)).toBe(true)
  })

  it("reports no position when nothing is marked", () => {
    expect(joinPassages([A, C], -1)).toMatchObject({ start: -1, end: -1 })
  })
})

describe("buildSourcePage", () => {
  it("shows the cited page with the passage marked", () => {
    const page = buildSourcePage([pdf], cite(B, { page: 2 }))
    expect(page).toMatchObject({ title: "handbook.pdf", place: "Page 2", cited: B, note: undefined })
    expect(page.before).toContain("Shipping is free") // passage A runs on to page 2
    expect(page.after).toContain(C)
    expect(page.before + page.cited + page.after).not.toContain("Appendix")
  })

  it("finds the passage whatever its line breaks", () => {
    expect(buildSourcePage([pdf], cite(C.replace("receipt and", "receipt\nand"), { page: 2 })).cited).toBe(C)
  })

  it("shows the page without a highlight, and says so, when the passage is not in it", () => {
    const page = buildSourcePage([pdf], cite("A sentence that was rewritten since.", { page: 3 }))
    expect(page.cited).toBe("")
    expect(page.before).toBe("Appendix on page three.")
    expect(page.note).toMatch(/nothing is highlighted/)
  })

  it("shows the neighbouring text for a file without pages", () => {
    const doc: SourceDocument = { id: "d2", name: "notes.docx", chunks: ["One.", "Two.", "Three.", "Four.", "Five.", "Six."], chunkSections: Array(6).fill("Intro") }
    const page = buildSourcePage([doc], { content: "Four.", source: "notes.docx", documentId: "d2", section: "Intro" })
    expect(page).toMatchObject({ place: "Intro", cited: "Four.", before: "Two.\n\nThree.\n\n", after: "\n\nFive.\n\nSix." })
    expect(page.note).toMatch(/no pages/)
  })

  it("falls back to the passage alone when the document is gone or was saved without it", () => {
    expect(buildSourcePage([], cite(B, { page: 2 }))).toMatchObject({ cited: B, before: "", note: expect.stringMatching(/removed/) })
    const old: SourceDocument = { id: "d1", name: "handbook.pdf", chunks: ["Other text."] }
    expect(buildSourcePage([old], cite(B))).toMatchObject({ cited: B, note: expect.stringMatching(/could not be found/) })
  })

  it("finds a document by name when the answer was saved before ids were kept", () => {
    expect(buildSourcePage([pdf], { content: B, source: "handbook.pdf", page: 2 }).cited).toBe(B)
  })
})

describe("placeOf", () => {
  it("names a page, a range or a section", () => {
    expect([placeOf({ page: 4 }), placeOf({ page: 4, pageEnd: 5 }), placeOf({ section: "Sheet 1" }), placeOf({})]).toEqual(["Page 4", "Pages 4–5", "Sheet 1", ""])
  })
})
