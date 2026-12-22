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
