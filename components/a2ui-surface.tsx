"use client"

import { answerCatalog, SurfaceHostContext, type SurfaceHost } from "@/components/a2ui-catalog"
import type { A2uiMessage } from "@/lib/a2ui-answer"
import { A2uiSurface } from "@a2ui/react"
import { MessageProcessor } from "@a2ui/web_core"
import { Component, useEffect, useState, type ReactNode } from "react"

/** A part the renderer cannot draw must not take the written answer down with it. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.warn("The interactive part of an answer could not be drawn:", error)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const MAX_QUESTION = 500

/** A choice is kept as a list, which formatString writes as JSON: ["Model B"] reads as Model B. */
function readable(question: string): string {
  return question
    .replace(/\[\s*"(?:[^"\\]|\\.)*"\s*(?:,\s*"(?:[^"\\]|\\.)*"\s*)*\]/g, (list) => {
      try {
        return (JSON.parse(list) as string[]).join(", ")
      } catch {
        return list
      }
    })
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Draws checked A2UI messages with the official renderer. Loaded on demand by
 * components/answer-surface.tsx: the renderer is far larger than the rest of the chat.
 */
export default function A2uiAnswer({ messages, host, onAsk }: { messages: A2uiMessage[]; host: SurfaceHost; onAsk: (question: string) => void }) {
  // One processor per answer, as the A2UI client guide asks.
  const [surface] = useState(() => {
    const processor = new MessageProcessor([answerCatalog])
    const errors = processor.processMessagesWithErrors(messages)
    if (errors.length) {
      console.warn("The interactive part of an answer was left out:", errors)
      return null
    }
    return Array.from(processor.getSurfaces().values())[0] ?? null
  })

  // The one action an answer may send: its userMessage becomes the reader's next question.
  useEffect(() => {
    const listening = surface?.onAction.subscribe((action) => {
      const question = typeof action.userMessage === "string" ? readable(action.userMessage) : ""
      if (action.name === "ask" && question) onAsk(question.slice(0, MAX_QUESTION))
    })
    return () => listening?.unsubscribe()
  }, [surface, onAsk])

  if (!surface) return null
  return (
    <Guard>
      <SurfaceHostContext.Provider value={host}>
        <section aria-label="Interactive part of the answer" className="min-w-0 border-t-2 border-black pt-4">
          <A2uiSurface surface={surface} />
        </section>
      </SurfaceHostContext.Provider>
    </Guard>
  )
}
