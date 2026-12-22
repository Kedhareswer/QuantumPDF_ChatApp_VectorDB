import { InferenceClient } from "@huggingface/inference"
import { type NextRequest, NextResponse } from "next/server"
import { resolveApiKey } from "@/lib/server-key-guard"

export const runtime = "nodejs"
export const maxDuration = 60

type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
type ChatMessage = { role: "system" | "user" | "assistant"; content: string | ContentPart[] }

/** Only inline images: a remote URL would make the provider fetch it on the caller's behalf. */
function isContentPart(part: unknown): part is ContentPart {
  if (typeof part !== "object" || part === null) return false
  const p = part as { type?: unknown; text?: unknown; image_url?: { url?: unknown } }
  if (p.type === "text") return typeof p.text === "string"
  return p.type === "image_url" && typeof p.image_url?.url === "string" && p.image_url.url.startsWith("data:image/")
}

function isMessage(m: unknown): m is ChatMessage {
  if (typeof m !== "object" || m === null) return false
  const { role, content } = m as { role?: unknown; content?: unknown }
  return (
    (role === "system" || role === "user" || role === "assistant") &&
    (typeof content === "string" || (Array.isArray(content) && content.length > 0 && content.every(isContentPart)))
  )
}

/** Re-emit the provider's stream as minimal SSE: {delta} events, then [DONE] or {error}. */
function streamResponse(client: InferenceClient, params: Parameters<InferenceClient["chatCompletionStream"]>[0], signal: AbortSignal) {
  const encoder = new TextEncoder()
  const send = (payload: string) => encoder.encode(`data: ${payload}\n\n`)
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of client.chatCompletionStream(params, { signal })) {
          const delta = chunk.choices?.[0]?.delta?.content
          if (delta) controller.enqueue(send(JSON.stringify({ delta })))
        }
        controller.enqueue(send("[DONE]"))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(`Hugging Face stream failed for ${params.model}:`, message)
        if (!signal.aborted) controller.enqueue(send(JSON.stringify({ error: message })))
      } finally {
        try {
          controller.close()
        } catch {
          // Already closed by a client that went away.
        }
      }
    },
  })
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform" },
  })
}

/**
 * Chat completion through Hugging Face Inference Providers.
 *
 * Proxied (rather than called from the browser) so a server-side
 * HUGGINGFACE_API_KEY works for users who have not entered their own token.
 */
export async function POST(request: NextRequest) {
  let model = "openai/gpt-oss-120b"
  try {
    const body = await request.json()
    const messages: unknown[] = Array.isArray(body?.messages) ? body.messages : []
    // The user's own key, or the server's key for same-origin, rate-limited use only.
    const key = resolveApiKey(request, body?.apiKey, {
      provider: "huggingface",
      serverKey: process.env.HUGGINGFACE_API_KEY,
      perMinute: 30,
    })
    if (!key.ok) {
      return NextResponse.json({ error: key.error }, { status: key.status })
    }
    const token = key.token
    if (messages.length === 0 || !messages.every(isMessage)) {
      return NextResponse.json({ error: "messages must be a non-empty array of {role, content}" }, { status: 400 })
    }
    if (typeof body?.model === "string" && body.model.trim()) model = body.model.trim()

    const temperature = typeof body?.temperature === "number" ? Math.min(Math.max(body.temperature, 0), 2) : 0.1
    const maxTokens = typeof body?.maxTokens === "number" ? Math.min(Math.max(Math.floor(body.maxTokens), 1), 16384) : 2048

    const client = new InferenceClient(token)
    const params = { model, messages, temperature, max_tokens: maxTokens }
    if (body?.stream === true) return streamResponse(client, params, request.signal)
    const result = await client.chatCompletion(params)
    const text = result.choices?.[0]?.message?.content ?? ""
    return NextResponse.json({ text, model })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`Hugging Face chat completion failed for ${model}:`, message)
    // 502: the upstream provider failed, not this route.
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
