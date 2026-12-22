"use client"

import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Switch } from "@/components/ui/switch"
import type { DocumentQueue } from "@/hooks/use-document-queue"
import { RotateCw, Upload, X } from "lucide-react"

/** The button that opens the file picker. Files can be dropped anywhere on the page. */
export function DocumentUpload({ queue, onPick }: { queue: DocumentQueue; onPick: () => void }) {
  return (
    <div className="space-y-4">
      <button
        id="add-files"
        type="button"
        onClick={onPick}
        className="flex w-full flex-col items-center gap-1 border-2 border-dashed border-black bg-white px-4 py-6 text-center transition-colors duration-150 ease-out hover:bg-accent focus-visible:outline-black"
      >
        <Upload aria-hidden="true" className="mb-1 h-5 w-5" />
        <span className="text-sm font-semibold">Add files</span>
        <span className="text-xs text-gray-600">PDF, Word, slides, sheets, EPUB, pictures</span>
      </button>

      <div className="flex items-start justify-between gap-4">
        <label htmlFor="read-scans" className="cursor-pointer space-y-0.5">
          <span className="block text-sm font-medium">Read scanned pages too</span>
          <span className="block text-xs text-gray-600">For PDFs that mix text and scans. Slower.</span>
        </label>
        <Switch id="read-scans" checked={queue.readScans} onCheckedChange={queue.setReadScans} className="mt-0.5" />
      </div>
    </div>
  )
}

/** Files still being read, and those that failed. They stand where the finished document will be, so its arrival moves nothing. */
export function QueuedFiles({ queue }: { queue: DocumentQueue }) {
  if (queue.items.length === 0) return null
  return (
    <ul aria-label="Files being added" className="divide-y-2 divide-black border-2 border-black">
      {queue.items.map((item) => (
        <li key={item.id} className="space-y-2 p-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium" title={item.name}>{item.name}</p>
              <p role="status" className={`text-xs ${item.status === "failed" ? "text-destructive" : "text-gray-600"}`}>
                {item.status === "failed"
                  ? item.error
                  : item.status === "waiting"
                    ? "Read. It will be ready once you connect a provider."
                    : item.stage}
              </p>
            </div>
            {item.retryable && item.status === "failed" && (
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Try ${item.name} again`} onClick={() => queue.retry(item.id)}>
                <RotateCw />
              </Button>
            )}
            {/* Kept in place while indexing, when a file can no longer be stopped, so nothing moves. */}
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              disabled={item.status === "working" && item.percent >= 60}
              aria-label={item.status === "working" ? `Stop reading ${item.name}` : `Take ${item.name} off the list`}
              onClick={() => queue.remove(item.id)}
            >
              <X />
            </Button>
          </div>
          {item.status !== "failed" && <Progress aria-label={`Progress for ${item.name}`} value={item.percent} className="h-2" />}
        </li>
      ))}
    </ul>
  )
}
