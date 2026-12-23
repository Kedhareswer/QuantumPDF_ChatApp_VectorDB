"use client"

import { PHASE_TEXT } from "@/components/answer-progress"
import { ChatMessage } from "@/components/chat-message"
import { Composer, type AskOptions } from "@/components/composer"
import { StartGuide } from "@/components/start-guide"
import type { DocumentQueue } from "@/hooks/use-document-queue"
import { rememberQuestion } from "@/lib/question-history"
import { useAppStore } from "@/lib/store"
import { useEffect, useRef, type RefObject } from "react"

interface ChatInterfaceProps {
  input: string
  setInput: (value: string) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  /** The saved chat is still loading: hold the empty state so it does not flash. */
  restoring: boolean
  queue: DocumentQueue
  onAsk: (question: string, options?: AskOptions) => void
  onStop: () => void
  onConnect: () => void
  onPickFiles: () => void
  onSample: () => void
}

const NEAR_THE_END = 160

export function ChatInterface({ input, setInput, inputRef, restoring, queue, onAsk, onStop, onConnect, onPickFiles, onSample }: ChatInterfaceProps) {
  const { messages, isProcessing, modelStatus } = useAppStore()
  const scroller = useRef<HTMLDivElement>(null)
  const shownCount = useRef(0)
  const last = messages.at(-1)

  // A new question scrolls to the end. A growing answer is followed only by a reader who is already there.
  useEffect(() => {
    const box = scroller.current
    if (!box) return
    const isNew = shownCount.current !== messages.length
    shownCount.current = messages.length
    if (!messages.length) return
    if (isNew || box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_THE_END) box.scrollTop = box.scrollHeight
  }, [messages])

  const ask = (question: string, options?: AskOptions) => {
    rememberQuestion(question)
    onAsk(question, options)
  }

  return (
    <>
      <div className="@container flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden focus-visible:-outline-offset-4"
      >
        {/* As wide as the area with its scrollbar, so answers line up with the question box below. */}
        <div className="w-[100cqw]">
        <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
          {messages.length > 0 ? (
            <div className="space-y-8">
              {messages.map((message) => <ChatMessage key={message.id} message={message} onAsk={ask} busy={isProcessing || modelStatus !== "ready"} />)}
            </div>
          ) : (
            !restoring && <StartGuide queue={queue} onConnect={onConnect} onPickFiles={onPickFiles} onSample={onSample} onAsk={ask} />
          )}
        </div>
        </div>
      </div>
      </div>
      <p role="status" className="sr-only">
        {last?.metadata?.streaming ? PHASE_TEXT[last.metadata.streaming.phase] : last?.role === "assistant" ? "The answer is ready." : ""}
      </p>
      <div className="border-t-2 border-black bg-white">
        <Composer input={input} setInput={setInput} inputRef={inputRef} answering={isProcessing} connected={modelStatus === "ready"} onAsk={ask} onStop={onStop} />
      </div>
    </>
  )
}
