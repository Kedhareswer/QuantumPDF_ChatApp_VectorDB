"use client"

import { Button } from "@/components/ui/button"
import { Modal } from "@/components/ui/dialog"
import { useMediaQuery } from "@/hooks/use-media-query"
import type { Passage } from "@/lib/answer-passages"
import { buildSourcePage, type SourcePage } from "@/lib/source-page"
import { useAppStore } from "@/lib/store"
import { X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { create } from "zustand"

/** From this width the viewer stands beside the chat; below it, it covers the chat. */
export const BESIDE = "(min-width: 1280px)"

interface Shown {
  passage: Passage
  /** The citation number, as printed in the answer. */
  number: number
  /** What was clicked, so focus can go back to it. */
  opener: HTMLElement | null
  /** Changes with every click, so the same citation scrolls into view again. */
  nonce: number
}

const useSourceViewer = create<{ shown: Shown | null }>(() => ({ shown: null }))

/** Open the cited page. */
export function showSource(passage: Passage, number: number) {
  const active = document.activeElement
  useSourceViewer.setState({ shown: { passage, number, opener: active instanceof HTMLElement ? active : null, nonce: Date.now() } })
}

export const closeSource = () => useSourceViewer.setState({ shown: null })

/** PDF text breaks lines where the page did. Join those that stop in the middle of a sentence. */
const unwrap = (text: string) => text.replace(/([^\n])\n(?=\p{Ll})/gu, "$1 ")

function Sheet({ page, nonce }: { page: SourcePage; nonce: number }) {
  const mark = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (mark.current) mark.current.scrollIntoView({ block: "center", behavior: "auto" })
    else scroller.current?.scrollTo({ top: 0 })
  }, [page, nonce])

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-gray-100 p-4 sm:p-6">
      {page.note && <p className="mb-4 text-sm text-gray-700">{page.note}</p>}
      <div className="whitespace-pre-wrap border-2 border-black bg-white p-5 text-[15px] leading-7 [overflow-wrap:anywhere] sm:p-8">
        {unwrap(page.before).trimEnd()}
        {page.cited && (
          // A rule and a tint, not inverse text: the passage can run to a whole page.
          <mark ref={mark} className="my-4 block scroll-my-8 border-l-4 border-black bg-gray-100 py-3 pl-4 pr-3 text-black first:mt-0 last:mb-0">
            <span className="label-mono mb-1 block text-gray-600">Cited passage</span>
            {unwrap(page.cited).trim()}
          </mark>
        )}
        {unwrap(page.after).trimStart()}
      </div>
      <p className="mt-4 text-xs text-gray-600">This is the text that was read from the file. Its original layout is not kept.</p>
    </div>
  )
}

/**
 * The page behind a citation, with the cited passage marked. Beside the chat
 * on wide screens, where the chat stays usable; over it on narrow ones.
 */
export function SourceViewer() {
  const shown = useSourceViewer((state) => state.shown)
  const documents = useAppStore((state) => state.documents)
  const chatEmpty = useAppStore((state) => state.messages.length === 0)
  const beside = useMediaQuery(BESIDE)
  const panel = useRef<HTMLElement>(null)
  // The last one shown stays while the covering panel slides away.
  const [last, setLast] = useState(shown)
  if (shown && shown !== last) setLast(shown)
  const view = shown ?? last
  const page = useMemo(() => (view ? buildSourcePage(documents, view.passage) : null), [documents, view])
  const opener = shown?.opener ?? null
  const nonce = shown?.nonce

  // A new chat has no citation to show.
  useEffect(() => {
    if (chatEmpty) closeSource()
  }, [chatEmpty])

  const open = shown !== null
  useEffect(() => {
    if (!open || !beside) return
    const close = () => {
      const within = panel.current?.contains(document.activeElement)
      closeSource()
      // Focus goes back to the citation only if it was still in the viewer.
      if (within && opener?.isConnected) opener.focus()
    }
    const onKey = (event: KeyboardEvent) => {
      // Menus and dialogs close first.
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (document.querySelector("[role=menu], [role=listbox], [role=dialog], [role=alertdialog]")) return
      close()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [open, beside, opener])

  // Each citation moves focus into the viewer, so a keyboard or screen reader user lands on what opened.
  useEffect(() => {
    if (open && beside) panel.current?.focus({ preventScroll: true })
  }, [open, beside, nonce])

  if (!view || !page) return null
  const place = [page.place, `Source ${view.number}`].filter(Boolean).join(", ")

  if (!beside) {
    const back = view.opener
    return (
      <Modal
        open={open}
        onOpenChange={(next) => {
          if (next) return
          closeSource()
          // After the dialog has let go of focus.
          setTimeout(() => back?.isConnected && back.focus())
        }}
        title={page.title}
        description={place}
        placement="side"
        className="max-w-none sm:max-w-xl [&_h2]:[overflow-wrap:anywhere]"
      >
        <Sheet page={page} nonce={view.nonce} />
      </Modal>
    )
  }
  if (!shown) return null

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={`Source ${shown.number}: ${page.title}${page.place ? `, ${page.place}` : ""}`}
      className="flex h-dvh w-[clamp(22rem,32vw,32rem)] shrink-0 flex-col border-l-2 border-black bg-white focus:outline-none"
    >
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b-2 border-black pl-6 pr-4">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-bold" title={page.title}>{page.title}</h2>
          <p className="truncate text-xs text-gray-600">{place}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close source"
          className="shrink-0"
          onClick={() => {
            closeSource()
            if (opener?.isConnected) opener.focus()
          }}
        >
          <X />
        </Button>
      </header>
      <Sheet page={page} nonce={shown.nonce} />
    </aside>
  )
}
