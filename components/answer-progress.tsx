"use client"

import type { PipelinePhase } from "@/lib/rag-engine"

const STEPS: Array<{ label: string; phases: PipelinePhase[] }> = [
  { label: "Question", phases: ["guardrails_in", "context_resolve", "query_writer"] },
  { label: "Search", phases: ["embedding", "retrieval"] },
  { label: "Draft", phases: ["draft"] },
  { label: "Check", phases: ["verify", "revise", "guardrails_out"] },
]

const PHASE_TEXT: Record<PipelinePhase, string> = {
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

/** Where the answer currently is in the pipeline, shown above the growing draft. */
export function AnswerProgress({ phase, hasDraft }: { phase: PipelinePhase; hasDraft: boolean }) {
  const current = STEPS.findIndex((step) => step.phases.includes(phase))
  return (
    <div className={`space-y-2 ${hasDraft ? "border-b border-gray-200 pb-3" : ""}`}>
      <ol className="flex gap-1.5" aria-hidden="true">
        {STEPS.map((step, index) => (
          <li key={step.label} className="flex-1 space-y-1">
            <span
              className={`block h-1 ${
                index < current ? "bg-black" : index === current ? "bg-black animate-pulse motion-reduce:animate-none" : "bg-gray-200"
              }`}
            />
            <span className={`block font-mono text-[10px] uppercase tracking-wider ${index === current ? "text-black" : "text-gray-500"}`}>
              {step.label}
            </span>
          </li>
        ))}
      </ol>
      <p role="status" className="text-xs text-gray-600">{PHASE_TEXT[phase]}…</p>
    </div>
  )
}
