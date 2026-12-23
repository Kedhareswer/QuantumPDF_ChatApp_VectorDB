import { describe, expect, it } from "vitest"
import { MessageProcessor } from "@a2ui/web_core"
import { answerCatalog } from "@/components/a2ui-catalog"
import { A2UI_CATALOG_ID, A2UI_COMPONENTS, A2UI_EXAMPLE, A2UI_LIMITS, A2UI_PROMPT, a2uiProblem, parseA2ui, splitAnswer } from "@/lib/a2ui-answer"
import { DEFAULT_PIPELINE_SETTINGS, sanitizePipelineSettings } from "@/lib/pipeline-settings"

const block = (body: string) => `The warranty lasts 24 months [a.pdf, p.2].\n\n\`\`\`a2ui\n${body}\n\`\`\``
const surface = (components: unknown[]) => [
  { version: "1.0", createSurface: { surfaceId: "s", catalogId: A2UI_CATALOG_ID } },
  { version: "1.0", updateComponents: { surfaceId: "s", components } },
]

describe("splitAnswer", () => {
  it("separates the written answer from its interface", () => {
    expect(splitAnswer(block(A2UI_EXAMPLE))).toEqual({ text: "The warranty lasts 24 months [a.pdf, p.2].", ui: A2UI_EXAMPLE, open: false })
    expect(splitAnswer("Plain answer.")).toEqual({ text: "Plain answer.", ui: null, open: false })
  })

  it("hides a block, or its opening fence, that is still being written", () => {
    expect(splitAnswer('Answer.\n\n```a2ui\n{"version":"1.0","createSur')).toMatchObject({ text: "Answer.", open: true })
    expect(splitAnswer("Answer.\n\n```a2").text).toBe("Answer.\n")
    expect(splitAnswer("Answer.\n\n```js").text).toBe("Answer.\n\n```js")
  })

  it("leaves other code blocks in the text", () => {
    const answer = "Run this:\n\n```js\nconst a = 1\n```"
    expect(splitAnswer(answer)).toEqual({ text: answer, ui: null, open: false })
  })
})

describe("parseA2ui", () => {
  it("reads JSON lines or one JSON list, and points every surface at this app's catalog", () => {
    const lines = '{"createSurface":{"surfaceId":"s","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}\n{"deleteSurface":{"surfaceId":"s"}}'
    expect(parseA2ui(lines)).toEqual([{ version: "1.0", createSurface: { surfaceId: "s", catalogId: A2UI_CATALOG_ID } }])
    expect(parseA2ui(`[${A2UI_EXAMPLE.split("\n").join(",")}]`)).toHaveLength(3)
  })

  it("refuses broken JSON and oversized interfaces", () => {
    expect(parseA2ui('{"createSurface":')).toBeNull()
    expect(parseA2ui("x".repeat(A2UI_LIMITS.characters + 1))).toBeNull()
    expect(parseA2ui('{"updateDataModel":{"surfaceId":"s","value":{}}}')).toBeNull()
    const many = Array.from({ length: A2UI_LIMITS.components + 1 }, (_, i) => ({ id: `t${i}`, component: "Text", text: "x" }))
    expect(parseA2ui(surface(many).map((m) => JSON.stringify(m)).join("\n"))).toBeNull()
  })
})

describe("a2uiProblem", () => {
  const text = { id: "t", component: "Text", text: "x" }
  it("accepts a tree under root", () => {
    expect(a2uiProblem(surface([{ id: "root", component: "Column", children: ["t"] }, text]))).toBeNull()
  })

  it("refuses components outside the catalog, missing parts and loops", () => {
    expect(a2uiProblem(surface([{ id: "root", component: "Image", url: "https://example.com/x.png" }]))).toMatch(/Image is not allowed/)
    expect(a2uiProblem(surface([text]))).toMatch(/root/)
    expect(a2uiProblem(surface([{ id: "root", component: "Card", child: "gone" }]))).toMatch(/gone is missing/)
    expect(a2uiProblem(surface([{ id: "root", component: "Card", child: "a" }, { id: "a", component: "Card", child: "root" }]))).toMatch(/contains itself/)
    expect(a2uiProblem(surface([{ id: "root", component: "Column", children: { componentId: "t", path: "/items" } }, text]))).toMatch(/not named by its id/)
  })
})

describe("the answer catalog", () => {
  it("holds exactly the components the prompt describes", () => {
    expect([...answerCatalog.components.keys()].sort()).toEqual([...A2UI_COMPONENTS].sort())
    for (const name of A2UI_COMPONENTS) expect(A2UI_PROMPT).toContain(`- ${name}`.replace(/- (Column|Row|List|Card|Divider)/, "$1"))
    expect(answerCatalog.functions.has("openUrl")).toBe(false)
    expect(answerCatalog.functions.has("formatString")).toBe(true)
  })

  it("the example in the prompt is drawn by the real renderer without an error", () => {
    const messages = parseA2ui(A2UI_EXAMPLE)!
    expect(a2uiProblem(messages)).toBeNull()
    const processor = new MessageProcessor([answerCatalog])
    expect(processor.processMessagesWithErrors(messages)).toEqual([])
    expect(processor.getSurface("answer")?.dataModel.get("/product")).toEqual(["Model A"])
  })

  it("the renderer refuses a component whose properties are wrong", () => {
    const processor = new MessageProcessor([answerCatalog])
    expect(processor.processMessagesWithErrors(surface([{ id: "root", component: "Stat", label: 5 }])).length).toBeGreaterThan(0)
  })
})

describe("the setting", () => {
  it("is on by default and survives storage", () => {
    expect(DEFAULT_PIPELINE_SETTINGS.interactiveAnswersEnabled).toBe(true)
    expect(sanitizePipelineSettings({ interactiveAnswersEnabled: false }).interactiveAnswersEnabled).toBe(false)
    expect(sanitizePipelineSettings({ interactiveAnswersEnabled: "no" }).interactiveAnswersEnabled).toBe(true)
  })
})
