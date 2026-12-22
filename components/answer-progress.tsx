"use client"

import type { PipelinePhase } from "@/lib/rag-engine"

const STEPS: Array<{ label: string; phases: PipelinePhase[] }> = [
  { label: "Question", phases: ["guardrails_in", "context_resolve", "query_writer"] },
  { label: "Search", phases: ["embedding", "retrieval"] },
  { label: "Draft", phases: ["draft"] },
  { label: "Check", phases: ["verify", "revise", "guardrails_out"] },
]

export const PHASE_TEXT: Record<PipelinePhase, string> = {
  guardrails_in: "Checking your question",
  context_resolve: "Reading the conversation so far",
  query_writer: "Working out what to search for",
  embedding: "Preparing the search",
  retrieval: "Searching your documents",
  draft: "Writing the answer",
  verify: "Draft ready. Checking it against your documents",
  revise: "Rewriting parts the documents don’t support",
  guardrails_out: "Final safety check",
}

/** Where the answer is in the pipeline. It sits under the draft, so the text never moves when it goes. */
export function AnswerProgress({ phase }: { phase: PipelinePhase }) {
  const current = STEPS.findIndex((step) => step.phases.includes(phase))
  return (
    <div aria-hidden="true" className="space-y-2">
      <div className="flex gap-1">
        {STEPS.map((step, index) => (
          <span
            key={step.label}
            className={`h-1 flex-1 transition-colors duration-200 ${index <= current ? "bg-black" : "bg-gray-300"} ${index === current ? "animate-pulse" : ""}`}
          />
        ))}
      </div>
      <p className="text-xs text-gray-600">{PHASE_TEXT[phase]}</p>
    </div>
  )
}
