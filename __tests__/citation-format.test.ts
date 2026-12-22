import { describe, expect, it } from "vitest"
import { holdCitations, findCitedChunk, linkCitations } from "@/lib/citation-format"

const chunks = [
  { documentName: "Common_Labs.pdf", page: 3 },
  { documentName: "Common_Labs.pdf", page: 1 },
  { documentName: "Other Report.docx" },
]

describe("findCitedChunk", () => {
  it("matches file and page exactly", () => {
    expect(findCitedChunk("Common_Labs.pdf, p.1", chunks)).toBe(1)
  })

  it("falls back to the first chunk of the file when the page is missing", () => {
    expect(findCitedChunk("Common_Labs.pdf, p.99", chunks)).toBe(0)
    expect(findCitedChunk("Other Report.docx", chunks)).toBe(2)
  })

  it("returns -1 for an unknown file", () => {
    expect(findCitedChunk("Nope.pdf, p.1", chunks)).toBe(-1)
  })
})

describe("findCitedChunk with page ranges and sections", () => {
  const rich = [
    { documentName: "Labs, 2024 Edition.pdf", page: 4, pageEnd: 5 },
    { documentName: "Labs, 2024 Edition.pdf", page: 6 },
    { documentName: "budget.xlsx", section: "Q2" },
    { documentName: "budget.xlsx", section: "Q3" },
  ]

  it("matches a page range, en dash or hyphen", () => {
    expect(findCitedChunk("Labs, 2024 Edition.pdf, p.4–5", rich)).toBe(0)
    expect(findCitedChunk("Labs, 2024 Edition.pdf, p.4-5", rich)).toBe(0)
  })

  it("matches a single page inside a chunk's range", () => {
    expect(findCitedChunk("Labs, 2024 Edition.pdf, p.5", rich)).toBe(0)
    expect(findCitedChunk("Labs, 2024 Edition.pdf, p.6", rich)).toBe(1)
  })

  it("matches a section even though the file name contains a comma", () => {
    expect(findCitedChunk("budget.xlsx, Q3", rich)).toBe(3)
  })

  it("links section citations end to end", () => {
    expect(linkCitations("Revenue rose [budget.xlsx, Q3].", rich)).toBe("Revenue rose[4](#cite-4).")
  })
})

describe("linkCitations", () => {
  it("numbers citations by chunk position, not by order of appearance", () => {
    const out = linkCitations("A [Common_Labs.pdf, p.1]. B [Common_Labs.pdf, p.3].", chunks)
    expect(out).toBe("A[2](#cite-2). B[1](#cite-1).")
  })

  it("emits one link per citation when a claim cites several chunks", () => {
    const out = linkCitations("X [Common_Labs.pdf, p.3] [Other Report.docx].", chunks)
    expect(out).toBe("X[1](#cite-1)[3](#cite-3).")
  })

  it("collapses a repeated citation on the same claim", () => {
    expect(linkCitations("X [Common_Labs.pdf, p.3] [Common_Labs.pdf, p.3].", chunks)).toBe("X[1](#cite-1).")
  })

  it("adds no Sources footer", () => {
    expect(linkCitations("A [Common_Labs.pdf, p.1].", chunks)).not.toContain("Sources")
  })

  it("keeps an unmatched citation as written", () => {
    expect(linkCitations("A [Nope.pdf, p.2].", chunks)).toBe("A [Nope.pdf, p.2].")
  })

  it("does not touch markdown links or numeric arrays", () => {
    const input = "See [the docs](https://example.com) and the list [1, 2, 3]."
    expect(linkCitations(input, chunks)).toBe(input)
  })
})

describe("holdCitations", () => {
  it("shows an unnumbered chip while the answer is written and hides a half-typed marker", () => {
    expect(holdCitations("Paid in 14 days [policy.pdf, p.1]. Then [poli")).toBe("Paid in 14 days[·](#cite-0). Then")
    expect(holdCitations("A [a.pdf, p.1] [a.pdf, p.2].")).toBe("A[·](#cite-0)[·](#cite-0).")
    expect(holdCitations("Use [a link](https://x.org) and [1, 2]")).toBe("Use [a link](https://x.org) and [1, 2]")
  })

  it("closes bold text that is still being typed", () => {
    expect(holdCitations("Stored in **your own ")).toBe("Stored in **your own**")
    expect(holdCitations("Stored in **")).toBe("Stored in ")
    expect(holdCitations("**Done** and more")).toBe("**Done** and more")
  })
})
