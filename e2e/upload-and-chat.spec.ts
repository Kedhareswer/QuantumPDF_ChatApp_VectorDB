import { expect, test } from "@playwright/test"
import { buildPdf, seedSavedSettings, stubGroq, textOf, type ChatRequest } from "./helpers"

/**
 * Full browser flow against the production build: configure a provider,
 * upload a two-page PDF through the real liteparse route, ask a question,
 * check the answer, its page citation and its fact-check badge, then reload
 * and check that documents and chat history were restored from IndexedDB.
 *
 * The AI provider (Groq) is stubbed at the network layer — no key, no cost —
 * so this verifies the app's own wiring, not a provider's live behaviour.
 */

const PAGE_1 = "Shipping is free for orders above fifty euros within the European Union."
const PAGE_2 = "The product warranty lasts 24 months from the date of purchase and covers manufacturing defects."

function reply(request: ChatRequest): string {
  if (textOf(request.messages[0]?.content).includes("fact-checker")) {
    return JSON.stringify({ claims: [{ claim: "The warranty lasts 24 months", supported: true }], verdict: "pass" })
  }
  return textOf(request.messages[request.messages.length - 1]?.content).includes("<sources>")
    ? "The warranty lasts 24 months from purchase [e2e-handbook.pdf, p.2]."
    : "OK"
}

test.beforeEach(({ page }) => seedSavedSettings(page))

test("upload a PDF, ask a question, get a page-cited, fact-checked answer that survives a reload", async ({ page }) => {
  const seen = await stubGroq(page, reply)
  const prompts = () => seen.map((request) => textOf(request.messages[request.messages.length - 1]?.content))
  await page.goto("/")

  // Configure the provider: entering a key triggers (debounced) engine initialization.
  await page.getByPlaceholder("Enter your API key").first().fill("gsk_e2e_test_key")
  await expect.poll(() => prompts().some((p) => p.includes("Reply with OK")), { timeout: 30_000 }).toBe(true)

  // Upload through the real /api/pdf/extract route.
  await page.locator('[data-tour="tab-documents"]').first().click()
  await page.locator('input[type="file"]').setInputFiles({
    name: "e2e-handbook.pdf",
    mimeType: "application/pdf",
    buffer: buildPdf([PAGE_1, PAGE_2]),
  })
  await page.getByRole("button", { name: "Process Document" }).click()
  await expect(page.getByText("Document Added").first()).toBeVisible({ timeout: 60_000 })

  // Ask.
  const input = page.locator("#chat-input")
  await expect(input).toBeEnabled()
  await input.fill("How long does the product warranty last?")
  await page.getByRole("button", { name: "Send message" }).click()

  await expect(page.getByText("The warranty lasts 24 months from purchase").first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/Grounded: 100%/).first()).toBeVisible()

  // The answering prompt labelled the chunk with the pages it spans: both pages
  // are short, so the chunker merges them, and the warranty text is on page 2.
  const answerPrompt = prompts().find((p) => p.includes("<sources>")) ?? ""
  expect(answerPrompt).toContain("[SOURCE: e2e-handbook.pdf | Pages 1–2]")
  expect(answerPrompt).toMatch(/Pages 1–2\][\s\S]*warranty/)

  // Reload: documents and chat history come back from IndexedDB.
  await page.waitForTimeout(1_000) // let the debounced message save run
  await page.reload()
  await expect(page.getByText("How long does the product warranty last?").first()).toBeVisible()
  await page.locator('[data-tour="tab-documents"]').first().click()
  await expect(page.getByText("e2e-handbook.pdf").first()).toBeVisible()
})
