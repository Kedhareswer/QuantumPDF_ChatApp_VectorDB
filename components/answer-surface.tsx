"use client"

import { a2uiProblem, parseA2ui, type A2uiMessage } from "@/lib/a2ui-answer"
import type { CitableChunk } from "@/lib/citation-format"
import { useEffect, useMemo, useState, type ComponentType } from "react"

type Renderer = ComponentType<{
  messages: A2uiMessage[]
  host: { passages: CitableChunk[]; onCite: (index: number) => void; busy: boolean }
  onAsk: (question: string) => void
}>

let renderer: Renderer | null = null
let loading: Promise<Renderer> | null = null

/** Fetch the A2UI renderer. Called while an answer is still being written, so it is there when the answer is. */
export function loadSurfaceRenderer(): Promise<Renderer> {
  loading ??= import("@/components/a2ui-surface").then(
    (module) => (renderer = module.default),
    (error) => {
      loading = null
      throw error
    },
  )
  return loading
}

/** What the block holds, or null when it is not a safe, complete interface. */
export function readSurface(source: string): A2uiMessage[] | null {
  const messages = parseA2ui(source)
  if (!messages) return null
  const problem = a2uiProblem(messages)
  if (problem) console.warn(`The interactive part of an answer was left out: ${problem}.`)
  return problem ? null : messages
}

interface AnswerSurfaceProps {
  source: string
  passages: CitableChunk[]
  onCite: (index: number) => void
  onAsk: (question: string) => void
  busy: boolean
}

/** The interactive part of an answer: figures, tabs, choices and follow-up questions the model laid out as A2UI. */
export function AnswerSurface({ source, passages, onCite, onAsk, busy }: AnswerSurfaceProps) {
  const messages = useMemo(() => readSurface(source), [source])
  const [Ready, setReady] = useState<Renderer | null>(() => renderer)

  useEffect(() => {
    if (!messages || Ready) return
    let current = true
    loadSurfaceRenderer().then((loaded) => current && setReady(() => loaded), () => {})
    return () => {
      current = false
    }
  }, [messages, Ready])

  if (!messages || !Ready) return null
  return <Ready key={source} messages={messages} host={{ passages, onCite, busy }} onAsk={onAsk} />
}
