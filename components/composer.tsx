"use client"

import { SourceMenu } from "@/components/source-menu"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { useAppStore } from "@/lib/store"
import { ArrowUp, ChevronDown, Square } from "lucide-react"
import { useState, type FormEvent, type KeyboardEvent, type RefObject } from "react"

export interface AskOptions {
  complexityLevel?: "simple" | "normal" | "complex"
  useContext?: boolean
  documentIds?: string[]
}

interface ComposerProps {
  input: string
  setInput: (value: string) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  answering: boolean
  connected: boolean
  onAsk: (question: string, options: AskOptions) => void
  onStop: () => void
}

const STYLES = { auto: "Automatic", fast: "Fast", thorough: "Thorough" } as const

/** The question box. Every control is always there, so the box never changes size on its own. */
export function Composer({ input, setInput, inputRef, answering, connected, onAsk, onStop }: ComposerProps) {
  const { documents, pipeline, setPipeline } = useAppStore()
  const [useDocuments, setUseDocuments] = useState(true)
  const [chosen, setChosen] = useState<string[]>([])
  const [thorough, setThorough] = useState(false)

  // A removed document must not stay selected.
  const selected = chosen.filter((id) => documents.some((doc) => doc.id === id))
  const disabled = !connected || (useDocuments && documents.length === 0)
  const style = pipeline.fastMode ? "fast" : thorough ? "thorough" : "auto"
  const placeholder = !connected
    ? documents.length > 0 || !useDocuments ? "Connect a provider to ask" : "Finish the steps above to ask"
    : disabled
      ? "Add a document to ask"
      : useDocuments ? "Ask about your documents" : "Ask the model anything"

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    const question = input.trim()
    if (!question || disabled || answering) return
    setInput("")
    onAsk(question, {
      useContext: useDocuments,
      complexityLevel: style === "thorough" ? "complex" : undefined,
      documentIds: selected.length ? selected : undefined,
    })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // isComposing: Enter also confirms a word in Japanese, Chinese and Korean input.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }

  return (
    <form onSubmit={submit} className="mx-auto w-full max-w-4xl px-4 pb-3 pt-4 sm:px-6">
      <div className="border-2 border-black bg-white transition-shadow duration-150 focus-within:shadow-hard">
        <Textarea
          id="chat-input"
          ref={inputRef}
          rows={1}
          value={input}
          disabled={disabled}
          aria-label="Your question"
          placeholder={placeholder}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={onKeyDown}
          className="block max-h-40 min-h-12 resize-none border-0 bg-transparent px-4 pb-1 pt-3 text-base leading-6 [field-sizing:content] focus-visible:outline-none disabled:opacity-100 md:text-[15px]"
        />
        <div className="flex items-center gap-1 p-2">
          <SourceMenu
            documents={documents}
            selected={selected}
            useDocuments={useDocuments}
            onChange={(next) => {
              setUseDocuments(next.useDocuments)
              setChosen(next.selected)
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="px-2" aria-label={`Answer style: ${STYLES[style]}`}>
                {STYLES[style]}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-72 max-w-[calc(100vw-2rem)]">
              <DropdownMenuRadioGroup
                value={style}
                onValueChange={(value) => {
                  setPipeline({ fastMode: value === "fast" })
                  setThorough(value === "thorough")
                }}
              >
                <DropdownMenuRadioItem value="auto">Automatic, fits the question</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="fast">Fast, one AI call, no fact check</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="thorough">Thorough, reads more passages</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {answering ? (
            <Button type="button" variant="outline" className="ml-auto w-10 px-0 sm:w-24" onClick={onStop} aria-label="Stop answering">
              <Square aria-hidden="true" className="fill-current" />
              <span className="max-sm:hidden">Stop</span>
            </Button>
          ) : (
            <Button type="submit" className="ml-auto w-10 px-0 sm:w-24" disabled={disabled || !input.trim()} aria-label="Send message">
              <ArrowUp aria-hidden="true" />
              <span className="max-sm:hidden">Send</span>
            </Button>
          )}
        </div>
      </div>
      <p className="mt-2 flex justify-between gap-4 text-xs text-gray-600">
        <span>Answers can be wrong. Check the page they cite.</span>
        <span className="max-sm:hidden">Shift + Enter adds a line</span>
      </p>
    </form>
  )
}
