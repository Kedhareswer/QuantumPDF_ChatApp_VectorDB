import { expect, test, type Page } from "@playwright/test"
import { buildPdf, seedSavedSettings, stubGroq, textOf, type ChatRequest } from "./helpers"

/**
 * An answer whose model added an A2UI v1.0 block: the block is drawn as
 * figures, a choice and buttons by the A2UI renderer, never shown as JSON,
 * and a button sends the reader's next question.
 */

const SOURCE = "[e2e-handbook.pdf, p.1]"
const TEXT = "The product warranty lasts 24 months from the date of purchase"

const message = (components: unknown[], data?: unknown) =>
  [
    { version: "1.0", createSurface: { surfaceId: "answer", catalogId: "any" } },
    { version: "1.0", updateComponents: { surfaceId: "answer", components } },
    ...(data ? [{ version: "1.0", updateDataModel: { surfaceId: "answer", path: "/", value: data } }] : []),
  ]
    .map((line) => JSON.stringify(line))
    .join("\n")

const SURFACE = message(
  [
    { id: "root", component: "Column", children: ["figure", "pick", "go"] },
    { id: "figure", component: "Stat", label: "Warranty", value: "24 months", note: SOURCE },
    {
      id: "pick",
      component: "ChoicePicker",
      label: "Which part do you want to know about?",
      options: [
        { label: "Claims", value: "claims" },
        { label: "Exclusions", value: "exclusions" },
      ],
      value: { "@path": "/part" },
    },
    {
      id: "go",
      component: "Button",
      child: "goText",
      variant: "primary",
      action: { event: { name: "ask", userMessage: { "@call": "formatString", args: { value: "What does the warranty say about ${/part}?" } } } },
    },
    { id: "goText", component: "Text", text: "Ask about this part" },
  ],
  { part: ["claims"] },
)

const OUTSIDE_PICTURE = message([{ id: "root", component: "Image", url: "https://tracker.example/pixel.png" }])

const answerPrompt = (request: ChatRequest) => textOf(request.messages[request.messages.length - 1]?.content)

function replyWith(block: string) {
  let answers = 0
  return (request: ChatRequest): string => {
    if (textOf(request.messages[0]?.content).includes("fact-checker")) {
      return JSON.stringify({ claims: [{ claim: "The warranty lasts 24 months", supported: true }], verdict: "pass" })
    }
    if (!answerPrompt(request).includes("<sources>")) return "OK"
    return answers++ === 0 ? `${TEXT} ${SOURCE}.\n\n\`\`\`a2ui\n${block}\n\`\`\`` : `Claims need the receipt ${SOURCE}.`
  }
}

async function askAboutTheWarranty(page: Page, seen: ChatRequest[]) {
  await page.goto("/")
  await page.getByLabel("API key", { exact: true }).fill("gsk_e2e_test_key")
  await expect.poll(() => seen.some((request) => answerPrompt(request).includes("Reply with OK")), { timeout: 30_000 }).toBe(true)
  await page.locator('[data-tour="tab-documents"]').first().click()
  await page.locator('input[type="file"]').setInputFiles({
    name: "e2e-handbook.pdf",
    mimeType: "application/pdf",
    buffer: buildPdf(["The product warranty lasts 24 months from the date of purchase and covers manufacturing defects."]),
  })
  await expect(page.getByText(/ added$/).first()).toBeVisible({ timeout: 60_000 })
  await page.locator("#chat-input").fill("How long does the product warranty last?")
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText(/^Fact check: 1 of 1 claims supported/).first()).toBeVisible({ timeout: 60_000 })
}

test.beforeEach(({ page }) => seedSavedSettings(page))

test("an answer's A2UI block is drawn, and its button asks the next question", async ({ page }) => {
  const seen = await stubGroq(page, replyWith(SURFACE))
  await askAboutTheWarranty(page, seen)

  // The model was told how to write the block.
  expect(seen.some((request) => textOf(request.messages[0]?.content).includes("A2UI v1.0"))).toBe(true)

  const surface = page.getByRole("region", { name: "Interactive part of the answer" })
  await expect(surface.getByText("24 months")).toBeVisible()
  await expect(surface.getByRole("button", { name: /^Show source 1/ })).toBeVisible()
  const answer = page.locator(".message-bubble-assistant").first()
  await expect(answer).not.toContainText("createSurface")
  await expect(answer).not.toContainText("```")

  // Choose, then ask: the choice is written into the question.
  await surface.getByText("Exclusions", { exact: true }).click()
  const before = seen.length
  await surface.getByRole("button", { name: "Ask about this part" }).click()
  await expect(page.locator(".message-bubble-user").nth(1)).toHaveText("What does the warranty say about exclusions?")
  await expect(page.getByText("Claims need the receipt").first()).toBeVisible({ timeout: 60_000 })

  // Earlier answers go back to the model as text, without their interface.
  const sent = seen
    .slice(before)
    .flatMap((request) => request.messages.filter((entry) => entry.role !== "system"))
    .map((entry) => textOf(entry.content))
    .join("\n")
  expect(sent).toContain(TEXT)
  expect(sent).not.toContain("createSurface")

  // The interface is part of the saved answer.
  await page.waitForTimeout(1_000)
  await page.reload()
  await expect(page.getByRole("region", { name: "Interactive part of the answer" }).getByText("24 months")).toBeVisible()
})

test("a block that asks for a picture from another site is left out, and nothing is fetched", async ({ page }) => {
  const outside: string[] = []
  page.on("request", (request) => {
    if (request.url().includes("tracker.example")) outside.push(request.url())
  })
  const seen = await stubGroq(page, replyWith(OUTSIDE_PICTURE))
  await askAboutTheWarranty(page, seen)

  const answer = page.locator(".message-bubble-assistant").first()
  await expect(answer).toContainText(TEXT)
  await expect(answer).not.toContainText("tracker.example")
  await expect(page.getByRole("region", { name: "Interactive part of the answer" })).toHaveCount(0)
  expect(outside).toEqual([])
})
