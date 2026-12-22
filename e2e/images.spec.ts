import { expect, test, type Page } from "@playwright/test"
import { jpegToPdf } from "../lib/image-document"
import { imagesIn, seedSavedSettings, stubGroq, textOf, type ChatRequest } from "./helpers"

/** A picture uploaded on its own: OCR, description, answers that use it, and clean-up. */

async function drawChart(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas")
    canvas.width = 1000
    canvas.height = 700
    const c = canvas.getContext("2d")!
    c.fillStyle = "#fff"
    c.fillRect(0, 0, 1000, 700)
    c.fillStyle = "#000"
    c.font = "bold 48px Arial"
    c.fillText("Quarterly revenue report", 60, 90)
    c.font = "36px Arial"
    ;["North 120", "South 340", "West 210"].forEach((label, i) => {
      c.fillText(label, 60, 220 + i * 150)
      c.fillRect(320, 180 + i * 150, [120, 340, 210][i] * 1.5, 60)
    })
    return canvas.toDataURL("image/png")
  })
  return Buffer.from(dataUrl.split(",")[1], "base64")
}

function reply(request: ChatRequest): string {
  const last = textOf(request.messages[request.messages.length - 1]?.content)
  if (textOf(request.messages[0]?.content).includes("fact-checker")) {
    return JSON.stringify({ claims: [{ claim: "South had the most revenue", supported: true }], verdict: "pass" })
  }
  if (last.includes("Describe this picture")) {
    return "DESCRIPTION: A horizontal bar chart of revenue by region. South is the longest bar.\nTEXT: Quarterly revenue report"
  }
  return last.includes("<sources>") ? "South had the most revenue, 340 [chart.png]." : "OK"
}

test("a picture can be read, described, searched, shown to the model and removed", async ({ page }) => {
  await seedSavedSettings(page)
  const seen = await stubGroq(page, reply)
  await page.goto("/")
  await page.getByPlaceholder("Enter your API key").first().fill("gsk_e2e_test_key")
  await expect.poll(() => seen.length, { timeout: 30_000 }).toBeGreaterThan(0)

  await page.getByRole("tab", { name: "Pipeline" }).click()
  await page.getByRole("switch", { name: /Show pictures to the model/ }).click()

  await page.locator('[data-tour="tab-documents"]').first().click()
  await page.locator('input[type="file"]').setInputFiles({ name: "chart.png", mimeType: "image/png", buffer: await drawChart(page) })
  await page.getByRole("button", { name: "Process Document" }).click()
  await expect(page.getByText("Document Added").first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText("Pictures (1)")).toBeVisible()

  // Nothing is sent until the user asks for it.
  expect(seen.flatMap(imagesIn)).toHaveLength(0)
  await page.getByRole("button", { name: "Describe 1 picture" }).click()
  await expect(page.getByText("Pictures described").first()).toBeVisible({ timeout: 30_000 })
  expect(seen.flatMap(imagesIn)).toHaveLength(1)

  await page.locator("#chat-input").fill("Which region had the most revenue?")
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText("South had the most revenue, 340").first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/Grounded: 100%/).first()).toBeVisible()

  const draft = seen.find((r) => textOf(r.messages.at(-1)?.content).includes("<sources>") && !textOf(r.messages[0].content).includes("fact-checker"))!
  const check = seen.find((r) => textOf(r.messages[0].content).includes("fact-checker"))!
  expect(imagesIn(draft)).toHaveLength(1)
  expect(imagesIn(check)).toHaveLength(1)
  expect(imagesIn(draft)[0]).toMatch(/^data:image\/jpeg;base64,/)
  // Real OCR of the picture and the AI description both reached the prompt.
  expect(textOf(draft.messages.at(-1)?.content)).toMatch(/Quarterly revenue report[\s\S]*South/i)
  expect(textOf(draft.messages.at(-1)?.content)).toContain("horizontal bar chart")

  await expect(page.getByText("Related pictures")).toBeVisible()
  await page.getByRole("button", { name: /Open picture/ }).last().click()
  await expect(page.getByRole("dialog")).toContainText("horizontal bar chart")
  await page.getByRole("button", { name: "Close" }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)

  await page.waitForTimeout(1_000) // let the debounced save run
  await page.reload()
  await page.locator('[data-tour="tab-documents"]').first().click()
  await expect(page.getByText("Pictures (1)")).toBeVisible()
  await expect(page.getByText("Related pictures")).toBeVisible()

  page.on("dialog", (dialog) => void dialog.accept())
  await page.getByRole("button", { name: /Remove|Delete/ }).last().click()
  await expect(page.getByText("Pictures (1)")).toHaveCount(0)
  const left = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open("quantum-pdf-images")
        open.onsuccess = () => {
          const count = open.result.transaction("images").objectStore("images").count()
          count.onsuccess = () => resolve(count.result)
        }
      }),
  )
  expect(left).toBe(0)
})

test("a model that refuses pictures still answers from text", async ({ page }) => {
  await seedSavedSettings(page)
  const seen = await stubGroq(page, (request) =>
    imagesIn(request).length > 0 ? { status: 400, message: "This model does not support image input" } : reply(request),
  )
  await page.goto("/")
  await page.getByPlaceholder("Enter your API key").first().fill("gsk_e2e_test_key")
  await expect.poll(() => seen.length, { timeout: 30_000 }).toBeGreaterThan(0)
  await page.getByRole("tab", { name: "Pipeline" }).click()
  await page.getByRole("switch", { name: /Show pictures to the model/ }).click()
  await page.locator('[data-tour="tab-documents"]').first().click()
  await page.locator('input[type="file"]').setInputFiles({ name: "chart.png", mimeType: "image/png", buffer: await drawChart(page) })
  await page.getByRole("button", { name: "Process Document" }).click()
  await expect(page.getByText("Document Added").first()).toBeVisible({ timeout: 90_000 })
  await page.locator("#chat-input").fill("Which region had the most revenue?")
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText("South had the most revenue, 340").first()).toBeVisible({ timeout: 60_000 })
})

test("a scanned PDF is read with OCR and its picture is extracted", async ({ page }) => {
  await seedSavedSettings(page)
  const seen = await stubGroq(page, reply)
  await page.goto("/")
  await page.getByPlaceholder("Enter your API key").first().fill("gsk_e2e_test_key")
  await expect.poll(() => seen.length, { timeout: 30_000 }).toBeGreaterThan(0)
  await page.locator('[data-tour="tab-documents"]').first().click()

  const png = await drawChart(page)
  const jpeg = await page.evaluate(async (src) => {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext("2d")!.drawImage(image, 0, 0)
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]
  }, `data:image/png;base64,${png.toString("base64")}`)
  await page.locator('input[type="file"]').setInputFiles({
    name: "scan.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(jpegToPdf(new Uint8Array(Buffer.from(jpeg, "base64")), 1000, 700)),
  })
  await page.getByRole("switch", { name: "Enable OCR fallback" }).click()
  await page.getByRole("button", { name: "Process Document" }).click()
  await expect(page.getByText("Document Added").first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText("Pictures (1)")).toBeVisible()
  await expect(page.getByRole("button", { name: "Open picture: Picture on page 1" })).toBeVisible()

  await page.locator("#chat-input").fill("Which region had the most revenue?")
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText("South had the most revenue, 340").first()).toBeVisible({ timeout: 60_000 })
  const draft = seen.find((r) => textOf(r.messages.at(-1)?.content).includes("<sources>"))!
  expect(textOf(draft.messages.at(-1)?.content)).toMatch(/scan\.pdf \| Page 1\][\s\S]*South 340/)
  // The switch for sending pictures is off by default.
  expect(seen.flatMap(imagesIn)).toHaveLength(0)
  await expect(page.getByText("Related pictures")).toBeVisible()
})
