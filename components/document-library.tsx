"use client"

import { confirmAction } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Modal } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { exportDocument, exportLibrary } from "@/lib/document-export"
import { count } from "@/lib/download"
import { useAppStore, type Document } from "@/lib/store"
import { Download, Eye, FileText, MoreVertical, Trash2 } from "lucide-react"
import { useState, type ReactNode } from "react"

function facts(doc: Document): string {
  const { pages, fileSize } = (doc.metadata ?? {}) as { pages?: number; fileSize?: number }
  const size = !fileSize ? "" : fileSize < 1024 * 1024 ? `${Math.max(1, Math.round(fileSize / 1024))} KB` : `${(fileSize / 1024 / 1024).toFixed(1)} MB`
  return [pages ? count(pages, "page") : "", count(doc.chunks.length, "passage"), size].filter(Boolean).join(", ")
}

interface DocumentLibraryProps {
  documents: Document[]
  onRemove: (id: string) => void
  /** Files on their way into the list. */
  queued?: ReactNode
}

export function DocumentLibrary({ documents, onRemove, queued }: DocumentLibraryProps) {
  const { addError } = useAppStore()
  const [reading, setReading] = useState<Document | null>(null)
  const [open, setOpen] = useState(false)

  const exportAll = async (format: "zip" | "markdown" | "json") => {
    try {
      await exportLibrary(documents, format)
    } catch (error) {
      addError({ type: "error", title: "Export failed", message: error instanceof Error ? error.message : "The file could not be made." })
    }
  }
  const remove = async (doc: Document) => {
    if (await confirmAction({ title: "Remove this document?", message: `“${doc.name}” and its pictures will be deleted from this browser.`, action: "Remove" })) onRemove(doc.id)
  }

  return (
    <section aria-labelledby="library-heading" className="space-y-3">
      <div className="flex h-9 items-center justify-between gap-2">
        <h3 id="library-heading" className="label-mono">
          Documents ({documents.length})
        </h3>
        {documents.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="-mr-3">
                <Download aria-hidden="true" /> Export all
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void exportAll("zip")}>Text files (ZIP)</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void exportAll("markdown")}>One Markdown file</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void exportAll("json")}>Data (JSON)</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {queued}
      {documents.length === 0 ? (
        !queued && <p className="text-sm text-gray-600">Nothing here yet. Documents you add stay in this browser.</p>
      ) : (
        <ul className="divide-y-2 divide-black border-2 border-black">
          {/* Newest first: a file that was just read stays where it was. */}
          {documents.toReversed().map((doc) => (
            <li key={doc.id} className="flex items-center gap-2 py-2 pl-3 pr-1">
              <FileText aria-hidden="true" className="h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={doc.name}>{doc.name}</p>
                <p className="truncate text-xs text-gray-600">{facts(doc)}</p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`Actions for ${doc.name}`}>
                    <MoreVertical />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => { setReading(doc); setOpen(true) }}>
                    <Eye aria-hidden="true" /> Read the text
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => exportDocument(doc, "text")}>
                    <Download aria-hidden="true" /> Save as text
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => exportDocument(doc, "passages")}>
                    <Download aria-hidden="true" /> Save passages (Markdown)
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => exportDocument(doc, "json")}>
                    <Download aria-hidden="true" /> Save data (JSON)
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void remove(doc)}>
                    <Trash2 aria-hidden="true" /> Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <Modal open={open} onOpenChange={setOpen} title={reading?.name ?? ""} description="The text answers are written from." className="max-w-3xl [overflow-wrap:anywhere]">
        {/* Focusable so the keyboard can scroll it. */}
        <div tabIndex={0} role="region" aria-label="Document text" className="min-h-0 overflow-y-auto whitespace-pre-wrap border-t-2 border-black p-4 text-sm leading-6 focus-visible:-outline-offset-2 sm:p-6">
          {reading?.content}
        </div>
      </Modal>
    </section>
  )
}
