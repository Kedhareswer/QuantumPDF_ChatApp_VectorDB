import { providerName } from "@/lib/ai-providers"
import { download, today } from "@/lib/download"
import { toValidDate } from "@/lib/session-share"
import type { Document, Message, useAppStore } from "@/lib/store"

type AppConfig = Pick<ReturnType<typeof useAppStore.getState>, "aiConfig" | "vectorDBConfig">

export interface ChatExport extends AppConfig {
  messages: Message[]
  documents: Document[]
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

const speaker = (message: Message) => (message.role === "user" ? "You" : "QuantumPDF")
const time = (message: Message) => toValidDate(message.timestamp).toLocaleTimeString()
const usedModel = ({ aiConfig }: ChatExport) => `${providerName(aiConfig.provider)}, ${aiConfig.model}`

export function chatMarkdown(chat: ChatExport): string {
  const head = `# QuantumPDF chat\n\n- Saved: ${new Date().toLocaleString()}\n- Documents: ${chat.documents.map((d) => d.name).join(", ") || "none"}\n- Model: ${usedModel(chat)}\n`
  const turns = chat.messages.map((message) => {
    const sources = message.sources?.length ? `\nSources:\n${message.sources.map((s, i) => `${i + 1}. ${String(s ?? "")}`).join("\n")}\n` : ""
    return `## ${speaker(message)}, ${time(message)}\n\n${message.content}\n${sources}`
  })
  return [head, ...turns].join("\n---\n\n")
}

function chatJson({ messages, documents, aiConfig, vectorDBConfig }: ChatExport): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      chatSession: {
        messages: messages.map(({ id, role, content, timestamp, sources, metadata }) => ({
          id, role, content, timestamp: toValidDate(timestamp).toISOString(), sources, metadata,
        })),
        documents: documents.map((doc) => ({
          id: doc.id, name: doc.name, uploadedAt: toValidDate(doc.uploadedAt).toISOString(), chunks: doc.chunks.length, metadata: doc.metadata,
        })),
        configuration: { aiProvider: aiConfig.provider, model: aiConfig.model, vectorDBType: vectorDBConfig.provider },
      },
    },
    null,
    2,
  )
}

/** Every value is escaped: document names and answers come from outside. */
function chatHtml(chat: ChatExport): string {
  return `<!DOCTYPE html>
<html lang="en"><head><title>QuantumPDF chat</title><style>
body { font-family: Arial, sans-serif; margin: 40px; line-height: 1.6; }
header { border-bottom: 2px solid #000; margin-bottom: 24px; }
section { margin-bottom: 24px; padding: 16px; border: 2px solid #000; break-inside: avoid; }
h2 { font-size: 14px; margin: 0 0 8px; }
</style></head><body>
<header><h1>QuantumPDF chat</h1>
<p>Saved ${escapeHtml(new Date().toLocaleString())}<br>Documents: ${escapeHtml(chat.documents.map((d) => d.name).join(", ") || "none")}<br>Model: ${escapeHtml(usedModel(chat))}</p></header>
${chat.messages
  .map(
    (message) => `<section><h2>${speaker(message)}, ${escapeHtml(time(message))}</h2>
<div>${escapeHtml(message.content).replace(/\n/g, "<br>")}</div>
${message.sources?.length ? `<p>Sources:</p><ol>${message.sources.map((source) => `<li>${escapeHtml(source)}</li>`).join("")}</ol>` : ""}</section>`,
  )
  .join("\n")}
</body></html>`
}

/** Returns false when the browser blocked the print window. */
export function exportChat(format: "markdown" | "json" | "pdf", chat: ChatExport): boolean {
  const name = `quantum-pdf-chat-${today()}`
  if (format === "markdown") download(`${name}.md`, chatMarkdown(chat), "text/markdown")
  else if (format === "json") download(`${name}.json`, chatJson(chat), "application/json")
  else {
    const page = window.open("", "_blank")
    if (!page) return false
    page.opener = null
    page.document.write(chatHtml(chat))
    page.document.close()
    page.focus()
    setTimeout(() => {
      if (page.closed) return
      page.print()
      page.close()
    }, 500)
  }
  return true
}

