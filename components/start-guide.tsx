"use client"

import { Button } from "@/components/ui/button"
import type { DocumentQueue } from "@/hooks/use-document-queue"
import { providerName } from "@/lib/ai-providers"
import { count } from "@/lib/download"
import { QUESTIONS, SAMPLE_NAME, SAMPLE_QUESTIONS } from "@/lib/sample-document"
import { useAppStore } from "@/lib/store"
import { ArrowRight, Check } from "lucide-react"
import type { ReactNode } from "react"

interface StartGuideProps {
  queue: DocumentQueue
  onConnect: () => void
  onPickFiles: () => void
  onSample: () => void
  onAsk: (question: string) => void
}

function Step({ number, title, done, current, children, actions }: { number: number; title: string; done: boolean; current: boolean; children: ReactNode; actions?: ReactNode }) {
  return (
    <li className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-6" aria-current={current ? "step" : undefined}>
      <div className="flex min-w-0 flex-1 gap-4">
        <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center border-2 border-black font-mono text-sm font-bold ${done ? "bg-black text-white" : "bg-white"}`}>
          {done ? <Check className="h-4 w-4" /> : number}
        </span>
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-semibold leading-8">{title}{done && <span className="sr-only"> (done)</span>}</h3>
          {/* Two lines are reserved, so a status change does not move the steps below. */}
          <p role="status" className="min-h-10 text-sm text-gray-600 [overflow-wrap:anywhere]">{children}</p>
        </div>
      </div>
      {actions && <div className="flex shrink-0 gap-2 pl-12 sm:w-40 sm:flex-col sm:pl-0">{actions}</div>}
    </li>
  )
}

/** The empty chat: what is left to set up, or where to begin. */
export function StartGuide({ queue, onConnect, onPickFiles, onSample, onAsk }: StartGuideProps) {
  const { aiConfig, modelStatus, documents } = useAppStore()
  const connected = modelStatus === "ready"
  const hasDocuments = documents.length > 0
  const provider = providerName(aiConfig.provider)

  if (connected && hasDocuments) {
    const questions = documents.length === 1 && documents[0].name === SAMPLE_NAME ? SAMPLE_QUESTIONS : QUESTIONS
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <h2 className="text-2xl font-bold tracking-tight">What do you want to know?</h2>
          <p className="text-sm text-gray-600">{count(documents.length, "document")} ready. Every answer cites the page it came from.</p>
        </div>
        <ul className="divide-y-2 divide-black border-2 border-black shadow-hard">
          {questions.map((question) => (
            <li key={question}>
              <button type="button" onClick={() => onAsk(question)} className="group flex min-h-14 w-full items-center justify-between gap-4 px-4 py-3 text-left text-[15px] transition-colors duration-150 hover:bg-black hover:text-white focus-visible:-outline-offset-4 sm:px-6">
                {question}
                <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const returning = hasDocuments || aiConfig.provider !== "openai"
  const item = queue.items.find(({ status }) => status !== "failed") ?? queue.items[0]
  const connectText = {
    ready: `${provider} is connected.`,
    loading: `Connecting to ${provider}.`,
    error: `${provider} did not accept the connection. Check the key in Setup.`,
    config: returning ? `Paste your ${provider} key again. Keys are never saved.` : "Answers come from a provider you choose, with your own key. The key is never saved.",
  }[modelStatus]
  const documentText = hasDocuments
    ? `${count(documents.length, "document")} ready.`
    : !item
      ? <>PDF, Word, slides, sheets, EPUB or pictures.<span className="max-lg:hidden"> Drop files anywhere on this page.</span></>
      : item.status === "failed"
        ? `${item.name}: ${item.error}`
        : item.status === "waiting"
          ? `${item.name} is read. It will be ready once a provider is connected.`
          : `${item.name}: ${item.stage}`

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-2xl font-bold tracking-tight">Ask your documents</h2>
        <p className="text-sm text-gray-600">Every answer cites the page it came from.</p>
      </div>
      <ol className="divide-y-2 divide-black border-2 border-black shadow-hard">
        <Step
          number={1}
          title="Connect an AI provider"
          done={connected}
          current={!connected}
          actions={!connected && <Button className="sm:w-full" onClick={onConnect}>{returning ? "Paste the key" : "Connect"}</Button>}
        >
          {connectText}
        </Step>
        <Step
          number={2}
          title="Add a document"
          done={hasDocuments}
          current={connected && !hasDocuments}
          actions={
            !hasDocuments && (
              <>
                <Button variant={connected ? "default" : "outline"} className="sm:w-full" onClick={onPickFiles}>Add files</Button>
                <Button variant="outline" className="sm:w-full" onClick={onSample} disabled={!!item && item.status !== "failed"}>Try the sample</Button>
              </>
            )
          }
        >
          {documentText}
        </Step>
        <Step number={3} title="Ask a question" done={false} current={false}>
          Click a number in the answer to read the passage behind it.
        </Step>
      </ol>
    </div>
  )
}
