"use client"

import { Button } from "@/components/ui/button"
import { count } from "@/lib/download"
import type { RAGDiagnostics, RAGEngine } from "@/lib/rag-engine"
import { Check, X } from "lucide-react"
import { useState } from "react"

/** A quick self-test of the search, for when answers look wrong. */
export function Diagnostics({ engine }: { engine: Pick<RAGEngine, "runDiagnostics"> }) {
  const [report, setReport] = useState<RAGDiagnostics | null>(null)
  const [error, setError] = useState("")
  const [running, setRunning] = useState(false)

  const run = async () => {
    setRunning(true)
    setError("")
    try {
      setReport(await engine.runDiagnostics())
    } catch (reason) {
      setReport(null)
      setError(reason instanceof Error ? reason.message : "The check could not run.")
    } finally {
      setRunning(false)
    }
  }

  const system = report?.systemStatus
  const broken = report?.documents.filter((doc) => !doc.hasValidStructure) ?? []
  const checks: Array<[boolean, string]> = report && system
    ? [
        [system.aiClientAvailable, system.aiClientAvailable ? `${system.currentModel} is connected` : "No provider is connected"],
        [broken.length === 0, broken.length ? `Damaged: ${broken.map((doc) => doc.name).join(", ")}. Remove and add again.` : `${count(system.documentsCount, "document")}, ${count(system.totalChunks, "passage")}`],
        ...(report.embeddingTest ? [[report.embeddingTest.success, report.embeddingTest.success ? `Embeddings work (${report.embeddingTest.dimensions} numbers each)` : `Embeddings failed: ${report.embeddingTest.error}`] as [boolean, string]] : []),
        ...(report.similarityTest ? [[report.similarityTest.success, report.similarityTest.success ? "Search finds passages" : "Search could not compare passages"] as [boolean, string]] : []),
      ]
    : []

  return (
    <section aria-labelledby="diagnostics-heading" className="space-y-4">
      <h3 id="diagnostics-heading" className="label-mono">Check the search</h3>
      <p className="text-xs text-gray-600">Tests the connection, your documents and the search. Uses one small provider request.</p>
      <Button variant="outline" className="w-full" onClick={() => void run()} disabled={running}>
        {running ? "Checking" : "Run the check"}
      </Button>
      <div role="status">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {checks.length > 0 && (
          <ul className="space-y-2 border-2 border-black p-3 text-sm">
            {checks.map(([ok, text]) => (
              <li key={text} className={`flex gap-2 [overflow-wrap:anywhere] ${ok ? "" : "text-destructive"}`}>
                {ok ? <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> : <X aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />}
                <span><span className="sr-only">{ok ? "Passed: " : "Failed: "}</span>{text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
