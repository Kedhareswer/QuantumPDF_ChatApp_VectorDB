import type { Page, Route } from "@playwright/test"

export type ContentPart = { type: string; text?: string; image_url?: { url: string } }
export interface ChatRequest {
  messages: Array<{ role: string; content: string | ContentPart[] }>
  stream?: boolean
}

export const textOf = (content: string | ContentPart[] | undefined): string =>
  typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n")

export const imagesIn = (request: ChatRequest): string[] =>
  request.messages.flatMap(({ content }) => (typeof content === "string" ? [] : content.flatMap((part) => part.image_url?.url ?? [])))

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, OPTIONS",
}

/** Stand in for Groq: no key, no cost. Streams when asked to, as the real API does. */
export async function stubGroq(page: Page, reply: (request: ChatRequest) => string | { status: number; message: string }): Promise<ChatRequest[]> {
  const seen: ChatRequest[] = []
  await page.route("https://api.groq.com/**", async (route: Route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS })
    const request = route.request().postDataJSON() as ChatRequest
    seen.push(request)
    const answer = reply(request)
    if (typeof answer !== "string") {
      return route.fulfill({
        status: answer.status,
        headers: { ...CORS, "content-type": "application/json" },
        body: JSON.stringify({ error: { message: answer.message } }),
      })
    }
    if (!request.stream) {
      return route.fulfill({
        status: 200,
        headers: { ...CORS, "content-type": "application/json" },
        body: JSON.stringify({ choices: [{ message: { role: "assistant", content: answer }, finish_reason: "stop" }] }),
      })
    }
    const events = (answer.match(/\S+\s*/g) ?? []).map((delta) => `data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`)
    await route.fulfill({
      status: 200,
      headers: { ...CORS, "content-type": "text/event-stream" },
      body: `${events.join("")}data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    })
  })
  return seen
}

/** State saved by the version of the app that is live before this one. */
export async function seedSavedSettings(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("e2e-seeded")) return // keep state across reloads
    sessionStorage.setItem("e2e-seeded", "1")
    localStorage.setItem("quantum-pdf-tour-completed", "true")
    localStorage.setItem(
      "quantum-pdf-store",
      JSON.stringify({
        state: {
          aiConfig: { provider: "groq", apiKey: "", model: "openai/gpt-oss-120b", baseUrl: "https://api.groq.com/openai/v1" },
          vectorDBConfig: { provider: "local", dimension: 1536 },
          activeTab: "settings",
          fastMode: false,
          rememberSession: true,
        },
        version: 3,
      }),
    )
  })
}

/** Minimal valid PDF with one text line per page, and `padding` bytes nobody reads. */
export function buildPdf(pages: string[], padding = 0): Buffer {
  const objs: string[] = []
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objs.push("<< /Type /Catalog /Pages 2 0 R >>")
  objs.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} /MediaBox [0 0 612 200] >>`)
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
  pages.forEach((text, i) => {
    const stream = `BT /F1 11 Tf 20 150 Td (${text}) Tj ET`
    objs.push(`<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`)
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  })
  if (padding > 0) objs.push(`<< /Length ${padding} >>\nstream\n${"x".repeat(padding)}\nendstream`)
  let pdf = "%PDF-1.4\n"
  const offsets: number[] = []
  objs.forEach((body, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
  pdf += `trailer\n<< /Root 1 0 R /Size ${objs.length + 1} >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(pdf, "latin1")
}
