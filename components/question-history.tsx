"use client"

import { confirmAction } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Modal } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { forgetQuestions, loadQuestions, type PastQuestion } from "@/lib/question-history"
import { History } from "lucide-react"
import { useRef, useState } from "react"

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

/** Earlier questions, to ask again. */
export function QuestionHistory({ onSelect }: { onSelect: (question: string) => void }) {
  const [open, setOpen] = useState(false)
  const [questions, setQuestions] = useState<PastQuestion[]>([])
  const [filter, setFilter] = useState("")
  const picked = useRef<string | null>(null)

  const change = (next: boolean) => {
    if (next) {
      setQuestions(loadQuestions())
      setFilter("")
    }
    setOpen(next)
  }
  const clear = async () => {
    if (!(await confirmAction({ title: "Forget your earlier questions?", message: "The list is deleted from this browser. Your chat stays.", action: "Forget them" }))) return
    forgetQuestions()
    setQuestions([])
  }
  const shown = questions.filter((item) => item.query.toLowerCase().includes(filter.toLowerCase()))

  return (
    <>
      <Button variant="outline" className="max-sm:w-10 max-sm:px-0" onClick={() => change(true)} aria-label="History of questions" aria-haspopup="dialog">
        <History aria-hidden="true" />
        <span className="max-sm:hidden">History</span>
      </Button>
      <Modal open={open} onOpenChange={change} placement="side" title="Earlier questions" description="Pick one to ask it again.">
        <div className="flex items-center gap-2 px-4 pb-4 sm:px-6">
          <Input aria-label="Search earlier questions" placeholder="Search" value={filter} onChange={(event) => setFilter(event.target.value)} />
          <Button variant="outline" disabled={questions.length === 0} onClick={() => void clear()}>Clear</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto border-t-2 border-black">
          {shown.length === 0 ? (
            <p className="p-4 text-sm text-gray-600 sm:px-6">{questions.length ? "No question matches." : "Questions you ask are listed here."}</p>
          ) : (
            <ul>
              {shown.map((item) => (
                <li key={item.id} className="border-b border-gray-300">
                  <button
                    type="button"
                    onClick={() => {
                      picked.current = item.query
                      setOpen(false)
                      // After the dialog has given focus back.
                      setTimeout(() => picked.current && onSelect(picked.current), 0)
                    }}
                    className="block w-full px-4 py-3 text-left transition-colors duration-150 hover:bg-accent focus-visible:-outline-offset-2 sm:px-6"
                  >
                    <span className="line-clamp-2 text-sm">{item.query}</span>
                    <time dateTime={item.timestamp} className="text-xs text-gray-600">{when(item.timestamp)}</time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </>
  )
}
