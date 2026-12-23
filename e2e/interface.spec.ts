import { expect, test, type Page } from "@playwright/test"
import { buildPdf, stubGroq, textOf, type ChatRequest } from "./helpers"

/** First visit, keyboard use, the phone drawer and the questions asked before anything is deleted. */

function reply(request: ChatRequest): string {
  if (textOf(request.messages[0]?.content).includes("fact-checker")) {
    return JSON.stringify({ claims: [{ claim: "stored in the browser", supported: true }], verdict: "pass" })
  }
  return textOf(request.messages.at(-1)?.content).includes("<sources>") ? "They are stored in your own browser [How QuantumPDF answers.pdf, p.2]." : "OK"
}

async function connectGroq(page: Page) {
  await page.getByRole("combobox", { name: "Provider" }).click()
  await page.getByRole("option", { name: "Groq" }).click()
  await page.getByLabel("API key", { exact: true }).fill("gsk_e2e_test_key")
  await expect(page.getByText(/^Connected\. /)).toBeVisible()
}

for (const width of [1440, 390]) {
  test(`a first visit leads from nothing to a cited answer at ${width} px`, async ({ page }) => {
    const phone = width < 1024
    await page.setViewportSize({ width, height: 844 })
    await stubGroq(page, reply)
    await page.goto("/")
    await expect(page.getByRole("heading", { name: "Ask your documents" })).toBeVisible()
    await expect(page.locator("#chat-input")).toBeDisabled()

    // The sample can come first: it is read now and indexed once a provider is connected.
    await page.getByRole("button", { name: "Try the sample" }).click()
    await expect(page.getByRole("main").getByText(/is read\. It will be ready once/)).toBeVisible({ timeout: 60_000 })

    await page.getByRole("button", { name: "Connect", exact: true }).click()
    await expect(page.getByLabel("API key", { exact: true })).toBeFocused()
    await connectGroq(page)
    if (phone) await page.getByRole("button", { name: "Close panel" }).click()

    await expect(page.getByRole("heading", { name: "What do you want to know?" })).toBeVisible({ timeout: 60_000 })
    await page.getByRole("button", { name: "Where are my documents stored?" }).click()
    await expect(page.locator(".markdown-content").getByText("They are stored in your own browser")).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText(/^Fact check: 1 of 1 claims supported/)).toBeVisible()

    // A citation opens its page, with the cited passage marked. Keyboard only.
    const citation = page.getByRole("button", { name: "Show source 1" }).first()
    await citation.focus()
    await page.keyboard.press("Enter")
    const viewer = phone ? page.getByRole("dialog") : page.getByRole("complementary", { name: /^Source 1: How QuantumPDF answers\.pdf, Pages? \d/ })
    await expect(viewer.getByRole("heading", { name: "How QuantumPDF answers.pdf" })).toBeVisible()
    await expect(viewer.getByText(/^Pages? \d+(–\d+)?, Source 1$/)).toBeVisible()
    const cited = viewer.locator("mark")
    await expect(cited).toBeInViewport()
    await expect(cited).toContainText("stored in your own browser")
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    const edges = async () => Object.values((await viewer.boundingBox())!).map(Math.round)
    if (phone) {
      // It covers the screen (once it has slid in), and the page behind it cannot be reached.
      await expect.poll(edges).toEqual([0, 0, width, 844])
      await expect(viewer.getByRole("button", { name: "Close" })).toBeVisible()
    } else {
      // It stands beside the chat, which stays in use.
      const chat = (await page.getByRole("main").boundingBox())!
      const [x, , w] = await edges()
      expect(Math.round(chat.x + chat.width)).toBe(x)
      expect(x + w).toBe(width)
      await expect(viewer).toBeFocused()
      await page.locator("#chat-input").fill("Still usable")
      await expect(page.locator("#chat-input")).toHaveValue("Still usable")
      // The list under the answer opens it too.
      await page.getByText(/^Sources \(\d+\)$/).click()
      await page.getByRole("button", { name: "Open the page, source 1" }).click()
      await expect(viewer).toBeFocused()
    }

    // Escape closes it and gives focus back to what opened it.
    await page.keyboard.press("Escape")
    await expect(viewer).toBeHidden()
    if (phone) await expect(citation).toBeFocused()
    else await expect(page.getByRole("button", { name: "Open the page, source 1" })).toBeFocused()

    // So does its button.
    await citation.click()
    await viewer.getByRole("button", { name: phone ? "Close" : "Close source" }).click()
    await expect(viewer).toBeHidden()
    await expect(citation).toBeFocused()
  })
}

test("the phone drawer takes focus, hides the page behind it and gives focus back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  const menu = page.getByRole("button", { name: "Open menu" })
  // Closed: nothing inside can be reached.
  await expect(page.locator("#sidebar")).toHaveAttribute("inert")
  await menu.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog", { name: "Documents and setup" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Close panel" })).toBeFocused()
  await expect(page.locator("main")).toHaveAttribute("inert")
  await page.keyboard.press("Escape")
  await expect(menu).toBeFocused()
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

test("the keyboard reaches the question box first and never a hidden control", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Ask your documents" })).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(page.getByRole("link", { name: "Skip to the question box" })).toBeFocused()
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press("Tab")
    const problem = await page.evaluate(() => {
      const node = document.activeElement as HTMLElement | null
      if (!node || node === document.body) return ""
      const box = node.getBoundingClientRect()
      const outlined = getComputedStyle(node).outlineStyle !== "none"
      const name = node.getAttribute("aria-label") || node.textContent || node.id
      if (!box.width || !box.height) return `${name}: no size`
      return outlined ? "" : `${name}: no focus outline`
    })
    expect(problem).toBe("")
  }
})

test("files that cannot be read say why, and nothing is deleted without a yes", async ({ page }) => {
  await stubGroq(page, reply)
  await page.goto("/")
  await connectGroq(page)
  await page.getByRole("tab", { name: /Documents/ }).click()
  await page.locator('input[type="file"]').setInputFiles([
    { name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) },
    { name: "song.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("x") },
    { name: "one.pdf", mimeType: "application/pdf", buffer: buildPdf(["The first file is about apples."]) },
    { name: "two.pdf", mimeType: "application/pdf", buffer: buildPdf(["The second file is about pears."]) },
  ])
  const files = page.getByRole("list", { name: "Files being added" })
  await expect(files.getByText("This file is empty.")).toBeVisible()
  await expect(files.getByText("This file type can't be read.", { exact: false })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Documents (2)" })).toBeVisible({ timeout: 60_000 })

  await page.getByRole("button", { name: "Actions for one.pdf" }).click()
  await page.getByRole("menuitem", { name: "Remove" }).click()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Documents (2)" })).toBeVisible()

  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Delete chat and documents" }).click()
  await page.getByRole("button", { name: "Delete everything" }).click()
  await expect(page.getByRole("heading", { name: "Documents (0)" })).toBeVisible()
})
