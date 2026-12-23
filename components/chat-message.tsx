"use client"

import { AnswerProgress } from "@/components/answer-progress"
import { AnswerSources } from "@/components/answer-sources"
import { showSource } from "@/components/source-viewer"
import { AnswerText } from "@/components/answer-text"
import { AnswerSurface, loadSurfaceRenderer } from "@/components/answer-surface"
import { AnswerImages } from "@/components/document-images"
import { Button } from "@/components/ui/button"
import { splitAnswer } from "@/lib/a2ui-answer"
import { getNumberedChunks } from "@/lib/answer-passages"
import { holdCitations, linkCitations } from "@/lib/citation-format"
import { useAppStore, type Message } from "@/lib/store"
import { Check, ChevronDown, Copy, TriangleAlert } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"

/** The answer without the model's own reasoning, which is listed under Details. */
export function answerOnly(content: string): string {
  return content
    .replace(/<think(?:ing)?>[\s\S]*?(<\/think(?:ing)?>|$)/gi, "")
    // Chats saved by older versions carry the review in front of the answer.
    .replace(/^## \S+ AI Reasoning Process[\s\S]*?\n## Response\s*/, "")
    .trim()
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

function CopyButton({ text }: { text: string }) {
  const { addError } = useAppStore()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      addError({ type: "error", title: "Could not copy", message: "The browser blocked the clipboard. Select the text instead." })
    }
  }
  return (
    // Fixed width: the label changes, the button does not.
    <Button variant="ghost" size="sm" className="-mr-2 w-24 shrink-0" onClick={() => void copy()}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </Button>
  )
}

function factCheck({ groundednessScore, verifiedClaims }: NonNullable<Message["metadata"]>): string {
  if (verifiedClaims) return `Fact check: ${verifiedClaims.supported} of ${verifiedClaims.total} claims supported`
  if (groundednessScore !== undefined) return `Not fact-checked. ${Math.round(groundednessScore * 100)}% of the wording matches the sources`
  return ""
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-3 py-2">
      <dt className="text-gray-600">{name}</dt>
      <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function AnswerDetails({ metadata }: { metadata: NonNullable<Message["metadata"]> }) {
  const { queryAnalysis: query, tokenUsage, relevanceScore, qualityMetrics, reasoning, responseTime } = metadata
  if (!query && !tokenUsage && !reasoning && relevanceScore === undefined) return null
  const extras = query ? [query.requiresHyDE && "hypothetical answer", query.requiresStepBack && "broader question"].filter(Boolean) : []
  return (
    <details className="group">
      <summary className="flex min-h-9 list-none items-center justify-between gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        How this was answered
        <ChevronDown aria-hidden="true" className="motion-move h-4 w-4 transition-transform duration-150 ease-out group-open:rotate-180" />
      </summary>
      <dl className="mt-2 divide-y divide-gray-300 border-2 border-black px-3 py-1 text-sm">
        {query && <Fact name="Searched for">{query.rewrittenQuery}</Fact>}
        {!!query?.alternativeQueries?.length && <Fact name="Also tried">{query.alternativeQueries.slice(0, 3).join("\n")}</Fact>}
        {query && <Fact name="Question type">{[query.queryType, query.complexity, ...extras].join(", ")}</Fact>}
        {relevanceScore !== undefined && <Fact name="Search match">{Math.round(relevanceScore * 100)}%</Fact>}
        {qualityMetrics && (
          <Fact name="Estimated quality">
            {`${Math.round(qualityMetrics.finalRating)}% (accuracy ${qualityMetrics.accuracyScore}, completeness ${qualityMetrics.completenessScore}, clarity ${qualityMetrics.clarityScore})`}
          </Fact>
        )}
        {responseTime !== undefined && <Fact name="Time">{seconds(responseTime)}</Fact>}
        {tokenUsage && <Fact name="Tokens">{tokenUsage.totalTokens.toLocaleString()}</Fact>}
        {reasoning && <Fact name="Fact check">{`${reasoning.finalRefinement}.\n${reasoning.criticalReview}`}</Fact>}
        {reasoning?.finalRefinement.startsWith("Draft revised") && <Fact name="First draft">{answerOnly(reasoning.initialThoughts)}</Fact>}
      </dl>
    </details>
  )
}

function Problems({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="flex gap-3 border-2 border-destructive p-3 text-sm">
      <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
        <p className="font-semibold">{title}</p>
        <ul className="list-disc space-y-1 pl-4">{items.map((item) => <li key={item}>{item}</li>)}</ul>
      </div>
    </div>
  )
}

export function ChatMessage({ message, onAsk, busy }: { message: Message; onAsk: (question: string) => void; busy: boolean }) {
  const isUser = message.role === "user"
  const metadata = message.metadata ?? {}
  const passages = getNumberedChunks(message)
  const { text, ui } = splitAnswer(answerOnly(message.content))
  const hasUi = ui !== null
  // A citation opens its page in the source viewer; the list under the answer stays for reading them all.
  const onCite = (index: number) => passages[index] && showSource(passages[index], index + 1)

  // Fetched while the answer is still being written, so the footer below it does not jump later.
  useEffect(() => {
    if (hasUi) void loadSurfaceRenderer().catch(() => {})
  }, [hasUi])
  const unsupported = metadata.verifiedClaims?.unsupportedClaims ?? []

  return (
    <article aria-label={isUser ? "Your question" : "Answer"} className={`flex flex-col gap-2 ${isUser ? "items-end" : ""}`}>
      <p className="flex items-center gap-3 font-mono text-xs text-gray-600">
        <span className="font-bold text-black">{isUser ? "You" : "Quantum"}</span>
        <time dateTime={message.timestamp.toISOString()}>{message.timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
      </p>
      {isUser ? (
        <div className="message-bubble message-bubble-user whitespace-pre-wrap text-[15px] leading-6 [overflow-wrap:anywhere]">{message.content}</div>
      ) : (
        <div className="message-bubble message-bubble-assistant space-y-4">
          {text && <AnswerText content={metadata.streaming ? holdCitations(text) : linkCitations(text, passages)} onCite={onCite} />}
          {ui !== null && !metadata.streaming && !metadata.stopped && <AnswerSurface source={ui} passages={passages} onCite={onCite} onAsk={onAsk} busy={busy} />}
          {metadata.streaming ? (
            <AnswerProgress phase={metadata.streaming.phase} />
          ) : (
            <div className="space-y-3 border-t-2 border-black pt-3">
              {metadata.stopped && <p className="text-sm text-gray-600">You stopped this answer, so it may be incomplete and was not checked.</p>}
              {unsupported.length > 0 && <Problems title="Not supported by your documents" items={unsupported.slice(0, 5)} />}
              {!!metadata.warnings?.length && <Problems title="Read this answer with care" items={metadata.warnings} />}
              <div className="flex min-h-9 items-center justify-between gap-3">
                <p className="text-xs text-gray-600">
                  {[factCheck(metadata), metadata.responseTime !== undefined && `Answered in ${seconds(metadata.responseTime)}`].filter(Boolean).join(". ")}
                </p>
                <CopyButton text={text} />
              </div>
              {metadata.images && <AnswerImages images={metadata.images} />}
              {passages.length > 0 && <AnswerSources passages={passages} onOpen={onCite} />}
              <AnswerDetails metadata={metadata} />
            </div>
          )}
        </div>
      )}
    </article>
  )
}
