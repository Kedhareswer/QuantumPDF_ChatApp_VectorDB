"use client"

import { Modal } from "@/components/ui/dialog"

const STAGES = [
  ["Read", "Your file becomes text, cut into short passages. Scans and pictures are read with OCR."],
  ["Search", "Your question finds the passages that match by meaning and by exact words."],
  ["Draft", "The model you connected answers from those passages and cites each one."],
  ["Check", "A second call tests every claim against your documents and rewrites what they don’t support."],
]

export function HowItWorks({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="How it works" description="What happens between your file and the answer.">
      <div className="min-h-0 space-y-6 overflow-y-auto px-4 pb-4 sm:px-6 sm:pb-6">
        <ol>
          {STAGES.map(([name, text], index) => (
            <li key={name} className="relative flex gap-4 pb-6 last:pb-0">
              {index < STAGES.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[15px] top-8 w-0.5 bg-black" />}
              <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center border-2 border-black bg-black font-mono text-sm font-bold text-white">{index + 1}</span>
              <div className="space-y-1 pt-1">
                <h3 className="text-sm font-semibold">{name}</h3>
                <p className="text-sm text-gray-600">{text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="border-t-2 border-black pt-4 text-sm text-gray-600">
          Documents and chat stay in this browser. The passages needed for an answer go to the provider you chose. Every stage can be changed in Setup, under Pipeline.
        </p>
      </div>
    </Modal>
  )
}
