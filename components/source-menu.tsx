"use client"

import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { count } from "@/lib/download"
import { ChevronDown, FileText } from "lucide-react"

interface SourceMenuProps {
  documents: Array<{ id: string; name: string }>
  /** Empty means every document. */
  selected: string[]
  useDocuments: boolean
  onChange: (next: { useDocuments: boolean; selected: string[] }) => void
}

/** What the next question is answered from. */
export function SourceMenu({ documents, selected, useDocuments, onChange }: SourceMenuProps) {
  const label = !useDocuments
    ? "No documents"
    : selected.length === 0
      ? "All documents"
      : selected.length === 1
        ? (documents.find((doc) => doc.id === selected[0])?.name ?? "1 document")
        : count(selected.length, "document")

  const toggle = (id: string) => {
    const next = selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]
    onChange({ useDocuments: true, selected: next.length === documents.length ? [] : next })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="min-w-0 max-w-44 px-2 sm:max-w-64" aria-label={`Answer from: ${label}`}>
          <FileText aria-hidden="true" />
          <span className="truncate">{label}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto">
        <DropdownMenuRadioGroup
          value={!useDocuments ? "none" : selected.length ? "some" : "all"}
          onValueChange={(value) => onChange({ useDocuments: value !== "none", selected: [] })}
        >
          <DropdownMenuRadioItem value="all">All documents ({documents.length})</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="none">No documents, just the model</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {documents.length > 1 && (
          <>
            <DropdownMenuSeparator />
            {documents.map((doc) => (
              <DropdownMenuCheckboxItem
                key={doc.id}
                checked={useDocuments && selected.includes(doc.id)}
                onCheckedChange={() => toggle(doc.id)}
                // Stay open: people pick several.
                onSelect={(event) => event.preventDefault()}
              >
                <span className="truncate">{doc.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
