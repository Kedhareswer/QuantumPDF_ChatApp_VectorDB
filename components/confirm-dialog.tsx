"use client"

import { Button } from "@/components/ui/button"
import { Modal } from "@/components/ui/dialog"
import { create } from "zustand"

interface Question {
  title: string
  message: string
  /** What the button does, such as "Remove". */
  action: string
}

const useQuestion = create<{ question: Question | null; open: boolean; answer: (yes: boolean) => void }>(() => ({
  question: null,
  open: false,
  answer: () => {},
}))

/** Ask before something that cannot be undone. Resolves to the answer; Escape means no. */
export function confirmAction(question: Question): Promise<boolean> {
  useQuestion.getState().answer(false)
  return new Promise((resolve) =>
    useQuestion.setState({
      question,
      open: true,
      answer: (yes) => {
        resolve(yes)
        // The text stays for the closing fade.
        useQuestion.setState({ open: false, answer: () => {} })
      },
    }),
  )
}

export function ConfirmHost() {
  const { question, open, answer } = useQuestion()
  return (
    <Modal alert open={open} onOpenChange={(next) => !next && answer(false)} title={question?.title ?? ""} description={question?.message} className="max-w-md">
      <div className="flex flex-col-reverse gap-3 p-4 pt-0 sm:flex-row sm:justify-end sm:p-6 sm:pt-0">
        <Button variant="outline" onClick={() => answer(false)}>Cancel</Button>
        <Button onClick={() => answer(true)}>{question?.action}</Button>
      </div>
    </Modal>
  )
}
