"use client"

import type { Passage } from "@/lib/answer-passages"
import { placeOf } from "@/lib/source-page"
import { ChevronDown } from "lucide-react"
import { useState } from "react"

/** PDF text breaks lines where the page did. Join those that stop in the middle of a sentence. */
const unwrap = (text: string) => text.replace(/([^\n])\n(?=\p{Ll})/gu, "$1 ")

/** The passages behind an answer. Passage n is citation n; `onOpen` shows one on its page. */
export function AnswerSources({ passages, onOpen }: { passages: Passage[]; onOpen: (index: number) => void }) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set())

  const toggle = (index: number) => {
    const next = new Set(expanded)
    if (!next.delete(index)) next.add(index)
    setExpanded(next)
  }

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group">
      <summary className="flex min-h-9 list-none items-center justify-between gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        Sources ({passages.length})
        <ChevronDown aria-hidden="true" className="motion-move h-4 w-4 transition-transform duration-150 ease-out group-open:rotate-180" />
      </summary>
      <ol className="mt-2 divide-y-2 divide-black border-2 border-black">
        {passages.map((passage, index) => {
          const full = expanded.has(index)
          return (
            <li
              key={index}
              className="flex gap-3 p-3"
            >
              <span aria-hidden="true" className="flex h-5 min-w-5 shrink-0 items-center justify-center bg-black px-1 font-mono text-[11px] font-bold text-white">{index + 1}</span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{passage.documentName || passage.source}</p>
                <p className="text-xs text-gray-600">
                  {[placeOf(passage), `${Math.round(passage.similarity * 100)}% match`].filter(Boolean).join(", ")}
                </p>
                <p className={`text-sm leading-6 text-gray-700 [overflow-wrap:anywhere] ${full ? "whitespace-pre-wrap" : "line-clamp-2"}`}>{unwrap(passage.content)}</p>
                <div className="flex flex-wrap gap-x-4">
                  {passage.content.length > 150 && (
                    <button type="button" aria-expanded={full} onClick={() => toggle(index)} className="min-h-6 text-xs font-semibold underline underline-offset-4 hover:no-underline">
                      {full ? "Show less" : "Show the whole passage"}
                      <span className="sr-only"> of source {index + 1}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`${passage.page ? "Open the page" : "Open in the file"}, source ${index + 1}`}
                    onClick={() => onOpen(index)}
                    className="min-h-6 text-xs font-semibold underline underline-offset-4 hover:no-underline"
                  >
                    {passage.page ? "Open the page" : "Open in the file"}
                  </button>
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
