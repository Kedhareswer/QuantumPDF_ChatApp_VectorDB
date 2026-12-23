"use client"

import { ChatActions } from "@/components/chat-actions"
import { SourceViewer } from "@/components/source-viewer"
import { splitAnswer } from "@/lib/a2ui-answer"
import { ChatInterface } from "@/components/chat-interface"
import type { AskOptions } from "@/components/composer"
import { ConfirmHost } from "@/components/confirm-dialog"
import { DocumentImages } from "@/components/document-images"
import { DocumentLibrary } from "@/components/document-library"
import { DocumentUpload, QueuedFiles } from "@/components/document-upload"
import { DropZone } from "@/components/drop-zone"
import { ErrorBoundary } from "@/components/error-boundary"
import { Notifications } from "@/components/notifications"
import { SetupPanel, type TestResult } from "@/components/setup-panel"
import { PHONE, Sidebar, type Panel } from "@/components/sidebar"
import { Button } from "@/components/ui/button"
import { ACCEPTED_FILES, useDocumentQueue } from "@/hooks/use-document-queue"
import { useImageTools } from "@/hooks/use-image-tools"
import { useMediaQuery } from "@/hooks/use-media-query"
import { AIClient, isAbortError } from "@/lib/ai-client"
import { providerName } from "@/lib/ai-providers"
import { prefetchAnydoc } from "@/lib/anydoc-client"
import { describedImagePassage, getImageLibrary, imageLabel } from "@/lib/image-library"
import { logger } from "@/lib/logger"
import { RAGEngine, type PipelinePhase } from "@/lib/rag-engine"
import { loadSample } from "@/lib/sample-document"
import { SessionPersistence, createIndexedDBStore } from "@/lib/session-persistence"
import { parseSharedSession, readSharedParam } from "@/lib/session-share"
import { useAppStore, type Document } from "@/lib/store"
import { VectorDatabaseClient } from "@/lib/vector-database-client"
import type { VectorDBConfig, VectorDocument } from "@/lib/vector-database-types"
import type { ExtractedImage } from "@/types/multimodal-types"
import { Menu } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

/**
 * Generates a unique id for chat messages. Defined at module scope so the
 * impure time/random calls are not flagged by the react-hooks purity rule
 * (and to avoid the previous `Date.now() + 1` collision hack).
 */
function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now()
}

function toVectorDocuments(document: Document): VectorDocument[] {
  return document.chunks.map((chunk: string, index: number) => ({
    id: `${document.id}_${index}`,
    content: chunk,
    embedding: document.embeddings[index] || [],
    metadata: {
      source: document.name,
      chunkIndex: index,
      documentId: document.id,
      timestamp: document.uploadedAt,
      ...(typeof document.chunkPages?.[index] === "number" && { page: document.chunkPages[index] }),
    },
  }))
}

/**
 * Pictures with alt text get a passage of their own, so they can be found without
 * any AI. Returns the passage number for each picture.
 */
function addAltTextPassages(document: Document, images: ExtractedImage[]): Array<number | undefined> {
  const isPicture = document.chunks.length > 0 && document.chunks[0].startsWith("[Image: ") && images.length === 1
  if (isPicture) return [0]
  return images.map((image, index) => {
    if (!image.altText) return undefined
    const label = imageLabel(image, index)
    const at = document.chunks.length
    document.chunks.push(describedImagePassage({ label }))
    if (document.chunkPages) document.chunkPages[at] = image.pageNumber ?? null
    if (document.chunkPageEnds) document.chunkPageEnds[at] = null
    if (document.chunkSections) document.chunkSections[at] = image.caption ?? null
    return at
  })
}

function detectQuestionComplexity(question: string): "simple" | "normal" | "complex" {
  if (/(what is|when|where|who|date|name|title)/i.test(question) && question.length < 50) return "simple"
  if (
    /(analyze|compare|evaluate|synthesize|implications|relationships|comprehensive|detailed analysis)/i.test(question) ||
    question.length > 150 ||
    (question.match(/\?/g) || []).length > 1
  ) {
    return "complex"
  }
  return "normal"
}

const STATUS = { config: "Not connected", loading: "Connecting", error: "Connection failed", ready: "" }

export default function QuantumPDFChatbot() {
  const {
    // State
    messages,
    documents,
    aiConfig,
    vectorDBConfig,
    isProcessing,
    modelStatus,
    sidebarOpen,

    // Actions
    addMessage,
    clearMessages,
    addDocument,
    replaceDocument,
    removeDocument,
    clearDocuments,
    setIsProcessing,
    setModelStatus,
    setActiveTab,
    setSidebarOpen,
    setSidebarCollapsed,
    addError,
    updateMessage,
    restoreSession,
    pipeline,
    rememberSession,
  } = useAppStore()

  const [ragEngine] = useState(() => new RAGEngine())
  // Documents (with embeddings) and chat history survive reloads via IndexedDB.
  const [persistence] = useState(() => new SessionPersistence(createIndexedDBStore()))
  const [sessionRestored, setSessionRestored] = useState(false)
  const [isSharedPreview, setIsSharedPreview] = useState(false)
  // Without its key or address an external index cannot be used, and the browser is searched alone.
  const indexIncomplete = vectorDBConfig.provider === "pinecone" ? !vectorDBConfig.apiKey : vectorDBConfig.provider === "weaviate" && !vectorDBConfig.url
  const vectorDB = useMemo(
    () => new VectorDatabaseClient(indexIncomplete ? { ...vectorDBConfig, provider: "local" } : vectorDBConfig),
    [indexIncomplete, vectorDBConfig],
  )
  const vectorDBRef = useRef(vectorDB)
  useEffect(() => {
    vectorDBRef.current = vectorDB
  }, [vectorDB])
  const abortRef = useRef<AbortController | null>(null)
  const handleStop = useCallback(() => abortRef.current?.abort(), [])

  const [input, setInput] = useState("")
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const isPhone = useMediaQuery(PHONE)
  // Raised by "Try again" to run the connection effect once more.
  const [connectAttempt, setConnectAttempt] = useState(0)

  const imageTools = useImageTools(ragEngine, async (document, from) => {
    replaceDocument(document)
    if (useAppStore.getState().rememberSession) await persistence.saveDocument(document)
    await vectorDBRef.current.addDocuments(toVectorDocuments(document).slice(from))
  })

  const syncReembeddedDocuments = useCallback(async () => {
    const updatedDocs = ragEngine.getDocuments()
    if (useAppStore.getState().rememberSession) {
      await Promise.all(updatedDocs.map((doc) => persistence.saveDocument(doc)))
    }
    const currentVectorDB = vectorDBRef.current
    if (currentVectorDB.isRemote && updatedDocs.length > 0) {
      try {
        for (const doc of updatedDocs) {
          const plainChunks = doc.chunks.map((c) => (typeof c === "string" ? c : c.content))
          const vecDocs = toVectorDocuments({ ...doc, chunks: plainChunks })
          if (vecDocs.length > 0) {
            await currentVectorDB.addDocuments(vecDocs)
          }
        }
      } catch (error) {
        console.warn("Vector DB re-sync failed after re-embedding:", error)
        addError({
          type: "warning",
          title: "Search index not updated",
          message: `Your documents were re-indexed here, but the external index was not updated: ${error instanceof Error ? error.message : "Unknown error"}`,
        })
      }
    }
  }, [addError, persistence, ragEngine])

  // Warm anydoc's wasm module in the background; it schedules its own idle deferral.
  useEffect(() => {
    prefetchAnydoc()
  }, [])

  // Query the external vector store (Pinecone/Weaviate) at retrieval time too.
  useEffect(() => {
    ragEngine.setVectorSearch(
      vectorDB.isRemote ? (embedding, limit, documentIds) => vectorDB.searchChunks(embedding, limit, documentIds) : null,
    )
  }, [ragEngine, vectorDB])

  // Restore the previous session once, before anything is saved over it.
  // Also checks for a shared #session= transcript preview link (base64url UTF-8).
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const params = new URLSearchParams(window.location.search)
      const sharedParam = readSharedParam(window.location)
      if (sharedParam !== null) {
        const parsed = parseSharedSession(sharedParam, createId)
        params.delete("session")
        const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`
        window.history.replaceState({}, "", cleanUrl)

        if (parsed.ok) {
          if (!cancelled) {
            restoreSession({ documents: [], messages: parsed.messages })
            setIsSharedPreview(true)
            addError({
              type: "info",
              title: "You are reading a shared chat",
              message: "Your own saved chat is untouched. Reload the page to go back to it.",
            })
            setSessionRestored(true)
          }
          return
        }

        if (!cancelled) {
          addError({
            type: "error",
            title: "This link could not be opened",
            message: parsed.error,
          })
        }
        // Invalid/corrupt/oversized links fall through to normal IndexedDB restore.
      }

      // Read once at mount: the persisted preference is already hydrated.
      if (!useAppStore.getState().rememberSession) {
        setSessionRestored(true)
        return
      }
      const [savedDocuments, savedMessages] = await Promise.all([persistence.loadDocuments(), persistence.loadMessages()])
      if (cancelled) return
      for (const doc of savedDocuments) {
        try {
          // Embeddings are restored with the document; the engine re-embeds
          // only if the current provider uses a different embedding model.
          await ragEngine.addDocument(doc)
        } catch (error) {
          console.error(`Failed to restore document ${doc.name}:`, error)
        }
      }
      await getImageLibrary().restore(savedDocuments.map((doc) => doc.id))
      if (cancelled) return
      if (savedDocuments.length > 0 || savedMessages.length > 0) {
        restoreSession({ documents: savedDocuments, messages: savedMessages })
        logger.debug(`Restored ${savedDocuments.length} document(s) and ${savedMessages.length} message(s)`)
      }
      setSessionRestored(true)
    })()
    return () => {
      cancelled = true
    }
  }, [addError, persistence, ragEngine, restoreSession])

  // Save the chat history (debounced; streaming updates a message many times).
  // Never overwrite saved IndexedDB history with a shared preview transcript.
  useEffect(() => {
    if (!sessionRestored || !rememberSession || isSharedPreview) return
    // An answer still being written is not history yet.
    const finished = messages.filter((m) => !m.metadata?.streaming)
    const timer = setTimeout(() => void persistence.saveMessages(finished), 500)
    return () => clearTimeout(timer)
  }, [isSharedPreview, messages, persistence, rememberSession, sessionRestored])

  // Turning "remember" off wipes what was saved; turning it on saves what is loaded now.
  useEffect(() => {
    if (!sessionRestored) return
    // A shared transcript opens without the saved session: leave its pictures alone.
    if (!isSharedPreview) void getImageLibrary().setPersistence(rememberSession)
    if (!rememberSession) {
      void persistence.clear()
    } else {
      ragEngine.getDocuments().forEach((doc) => void persistence.saveDocument(doc))
    }
  }, [isSharedPreview, persistence, ragEngine, rememberSession, sessionRestored])

  // Compared by value: the settings panel recreates this object on every edit.
  const embeddingKey = aiConfig.embedding ? JSON.stringify(aiConfig.embedding) : ""

  // Initialize RAG engine only when connection-defining fields change so dragging
  // temperature/maxTokens sliders never triggers live API calls.
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const canInit = Boolean(aiConfig.provider && (aiConfig.apiKey || aiConfig.provider === "huggingface"))
        if (canInit) {
          setModelStatus("loading")
          logger.debug("Initializing RAG engine with config:", {
            provider: aiConfig.provider,
            model: aiConfig.model,
            hasApiKey: !!aiConfig.apiKey
          })

          const { reembeddedDocuments } = await ragEngine.initialize({
            provider: aiConfig.provider,
            apiKey: aiConfig.apiKey,
            model: aiConfig.model,
            baseUrl: aiConfig.baseUrl,
            embedding: embeddingKey ? JSON.parse(embeddingKey) : undefined,
          })
          if (cancelled) return
          if (reembeddedDocuments > 0) {
            await syncReembeddedDocuments()
          }
          setModelStatus("ready")
          logger.debug("RAG engine initialized successfully")
        } else {
          setModelStatus("config")
          logger.debug("RAG engine waiting for configuration")
        }
      } catch (error) {
        if (cancelled) return
        console.error("Failed to initialize RAG engine:", error)
        setModelStatus("error", error instanceof Error ? error.message : "The provider did not answer.")
      }
    }, 600)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [connectAttempt, aiConfig.apiKey, aiConfig.baseUrl, aiConfig.model, aiConfig.provider, embeddingKey, ragEngine, setModelStatus, syncReembeddedDocuments])

  useEffect(() => {
    // Wait for typing to stop: connecting creates the index, and half a name must not become one.
    let cancelled = false
    const timer = setTimeout(() => {
      vectorDB.initialize().catch((error) => {
        if (cancelled) return
        console.error("Failed to initialize vector database:", error)
        addError({
          type: "warning",
          title: "Search index unavailable",
          message: `Passages are searched in this browser instead. ${error.message}`,
        })
      })
    }, 900)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [vectorDB, addError])

  const handleSendMessage = async (content: string, options?: AskOptions) => {
    const userMessage = {
      id: createId(),
      role: "user" as const,
      content,
      timestamp: new Date(),
    }

    // Taken before the question is added: earlier turns only, finished ones only.
    const recentHistory = messages
      .filter((msg) => !msg.metadata?.streaming)
      .slice(-10)
      .map((msg) => ({ role: msg.role, content: msg.role === "assistant" ? splitAnswer(msg.content).text : msg.content }))

    addMessage(userMessage)
    setIsProcessing(true)

    const controller = new AbortController()
    abortRef.current = controller
    const assistantId = createId()
    const startTime = nowMs()
    let shown = ""
    let phase: PipelinePhase = options?.useContext === false ? "draft" : "guardrails_in"

    addMessage({
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: new Date(),
      metadata: { streaming: { phase } },
    })

    // Models emit tokens far faster than the page can usefully re-render Markdown.
    let timer: ReturnType<typeof setTimeout> | null = null
    const paint = () => {
      timer = null
      updateMessage(assistantId, { content: shown, metadata: { streaming: { phase } } })
    }
    const schedulePaint = () => {
      timer ??= setTimeout(paint, 60)
    }
    const stopPainting = () => {
      if (timer) clearTimeout(timer)
      timer = null
    }

    try {
      // Determine complexity based on question characteristics
      const detectedComplexity = options?.complexityLevel || detectQuestionComplexity(content)
      const generation = { temperature: aiConfig.temperature, maxTokens: aiConfig.maxTokens }

      if (options?.useContext === false) {
        await new AIClient(aiConfig).generateTextStream(
          [...recentHistory, { role: "user" as const, content }],
          (token) => {
            shown += token
            schedulePaint()
          },
          undefined,
          undefined,
          { ...generation, signal: controller.signal },
        )
        stopPainting()
        updateMessage(assistantId, {
          content: shown,
          metadata: { responseTime: Math.round(nowMs() - startTime) },
        })
        return
      }

      const response = await ragEngine.query(content, {
        complexityLevel: detectedComplexity,
        conversationHistory: recentHistory,
        filters: options?.documentIds?.length ? { documentIds: options.documentIds } : undefined,
        settings: pipeline,
        generation,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === "phase") phase = event.phase
          else if (event.type === "token") shown += event.delta
          else shown = event.content
          schedulePaint()
        },
      })
      stopPainting()

      updateMessage(assistantId, {
        content: response.answer,
        sources: response.sources,
        metadata: {
          responseTime: Math.round(nowMs() - startTime),
          relevanceScore: response.relevanceScore,
          retrievedChunks: response.retrievedChunks,
          qualityMetrics: response.qualityMetrics,
          tokenUsage: response.tokenUsage,
          ...(response.reasoning && { reasoning: response.reasoning }),
          ...(response.queryAnalysis && { queryAnalysis: response.queryAnalysis }),
          ...(response.groundednessScore !== undefined && { groundednessScore: response.groundednessScore }),
          ...(response.hallucinationDetected !== undefined && { hallucinationDetected: response.hallucinationDetected }),
          ...(response.verifiedClaims && { verifiedClaims: response.verifiedClaims }),
          ...(response.warnings?.length && { warnings: response.warnings }),
          ...(response.images?.length && { images: response.images }),
        },
      })
    } catch (error) {
      stopPainting()
      if (controller.signal.aborted || isAbortError(error)) {
        updateMessage(assistantId, {
          content: shown || "Stopped before an answer was written.",
          metadata: { stopped: true, responseTime: Math.round(nowMs() - startTime) },
        })
        return
      }
      console.error("Error sending message:", error)
      const message = error instanceof Error ? error.message : "Unknown error"
      updateMessage(assistantId, {
        // Keep whatever already arrived; say plainly that it is incomplete.
        content: shown ? `${shown}\n\n_The answer was cut off: ${message}_` : `I couldn't answer that: ${message}`,
        metadata: { responseTime: Math.round(nowMs() - startTime) },
      })
    } finally {
      stopPainting()
      if (abortRef.current === controller) abortRef.current = null
      setIsProcessing(false)
    }
  }

  const addToLibrary = async (document: Document, images: ExtractedImage[], onProgress: (stage: string, percent: number) => void) => {
    const imagePassages = addAltTextPassages(document, images)
    await ragEngine.addDocument(document, ({ completed, total }) =>
      onProgress(`Indexing passage ${Math.min(completed + 1, total)} of ${total}`, total ? (completed / total) * 100 : 0),
    )
    addDocument(document)
    if (useAppStore.getState().rememberSession) void persistence.saveDocument(document)
    await getImageLibrary().add(document, images, imagePassages)
    try {
      if (indexIncomplete) throw new Error("Its key or address is missing in Setup, under Data.")
      await vectorDBRef.current.addDocuments(toVectorDocuments(document))
    } catch (error) {
      // The document works from this browser either way.
      addError({ type: "warning", title: "Not copied to the external index", message: error instanceof Error ? error.message : "Unknown error" })
    }
  }
  const queue = useDocumentQueue(modelStatus === "ready" && sessionRestored, addToLibrary)

  const handleRemoveDocument = async (id: string) => {
    try {
      ragEngine.removeDocument(id)
      removeDocument(id)
      await getImageLibrary().removeDocument(id)
      await persistence.deleteDocument(id)
      if (indexIncomplete) throw new Error("The external index was not reached: its key or address is missing in Setup, under Data.")
      await vectorDB.deleteDocument(id)

    } catch (error) {
      console.error("Error removing document:", error)
      addError({
        type: "error",
        title: "Not fully removed",
        message: error instanceof Error ? error.message : "Unknown error",
      })
    }
  }

  const handleNewChat = () => {
    setIsSharedPreview(false)
    clearMessages()
    inputRef.current?.focus()
  }

  /** Forget everything: what is saved in this browser, and the documents and chat of this session. */
  const handleDeleteEverything = async () => {
    setIsSharedPreview(false)
    await persistence.clear()
    await getImageLibrary().clear()
    ragEngine.clearDocuments()
    clearDocuments()
    clearMessages()
    vectorDB.clear().catch((error) => console.error("Failed to clear vector database:", error))
    addError({ type: "success", title: "Everything was deleted", message: "Documents, pictures and chat are gone from this browser." })
  }

  const handleTestVectorDB = async (config: VectorDBConfig): Promise<TestResult> => {
    try {
      const testDB = new VectorDatabaseClient(config)
      await testDB.initialize()
      const ok = await testDB.testConnection()
      return ok ? { ok: true } : { ok: false, error: "Check the address, index name and key." }
    } catch (error) {
      console.error("Vector DB test failed:", error)
      return { ok: false, error: error instanceof Error ? error.message : "Unknown error" }
    }
  }

  /** Open a panel wherever it lives on this screen, then move focus to where the work continues. */
  const openPanel = (panel: Panel, focusId?: string) => {
    setActiveTab(panel)
    setSidebarCollapsed(false)
    setSidebarOpen(true)
    // After the panel is shown and no longer inert.
    if (focusId) setTimeout(() => document.getElementById(focusId)?.focus({ preventScroll: true }), 50)
  }
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !sidebarOpen && isPhone) menuButton.current?.focus()
    wasOpen.current = sidebarOpen
  }, [isPhone, sidebarOpen])

  const pickFiles = () => filePicker.current?.click()
  const addSample = async () => {
    try {
      queue.add([await loadSample()])
    } catch (error) {
      addError({ type: "error", title: "The sample did not load", message: error instanceof Error ? error.message : "Try again." })
    }
  }

  const connected = modelStatus === "ready"
  const statusText = connected ? providerName(aiConfig.provider) : STATUS[modelStatus]

  return (
    <ErrorBoundary>
      {/* overflow-clip, not hidden: a hidden box can still be scrolled by focus or scrollIntoView, which would push the header away.
          h-dvh, not h-screen: on phones 100vh sits behind the browser toolbar and hides the question box */}
      <div className="relative flex h-dvh overflow-clip bg-white">
        <a
          href="#chat-input"
          onClick={(event) => {
            event.preventDefault()
            inputRef.current?.focus()
          }}
          className="fixed left-4 top-0 z-[80] -translate-y-full bg-black px-4 py-3 text-sm font-semibold text-white focus:translate-y-3 focus-visible:outline-black"
        >
          Skip to the question box
        </a>

        <input
          ref={filePicker}
          type="file"
          multiple
          accept={ACCEPTED_FILES}
          className="hidden"
          aria-label="Choose files"
          onChange={(event) => {
            queue.add(event.target.files ?? [])
            event.target.value = "" // so the same file can be chosen again
          }}
        />

        <Sidebar
          count={documents.length}
          documents={
            <div className="space-y-8">
              <h2 className="sr-only">Documents</h2>
              <DocumentUpload queue={queue} onPick={pickFiles} />
              <DocumentLibrary
                documents={documents}
                onRemove={(id) => void handleRemoveDocument(id)}
                queued={queue.items.length > 0 && <QueuedFiles queue={queue} />}
              />
              {imageTools.images.length > 0 && (
                <section aria-labelledby="pictures-heading" className="space-y-3">
                  <h3 id="pictures-heading" className="label-mono">Pictures ({imageTools.images.length})</h3>
                  <DocumentImages tools={imageTools} />
                </section>
              )}
            </div>
          }
          setup={
            <>
              <h2 className="sr-only">Setup</h2>
              <SetupPanel
                engine={ragEngine}
                onRetry={() => setConnectAttempt((attempt) => attempt + 1)}
                onTestStore={handleTestVectorDB}
                onClearSavedData={handleDeleteEverything}
              />
            </>
          }
        />

        <main inert={isPhone && sidebarOpen} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b-2 border-black px-4 sm:px-6">
            <h1 className="sr-only">QuantumPDF</h1>
            <div className="flex min-w-0 items-center gap-2">
              <Button
                ref={menuButton}
                variant="outline"
                size="icon"
                className="lg:hidden"
                aria-label="Open menu"
                aria-expanded={sidebarOpen}
                aria-controls="sidebar"
                onClick={() => setSidebarOpen(true)}
              >
                <Menu />
              </Button>
              <Button
                variant="ghost"
                className="min-w-0 px-2 sm:-ml-2 max-lg:sm:ml-0"
                onClick={() => openPanel("settings", "provider-key")}
                aria-label={`${statusText}${connected ? ` ${aiConfig.model}, connected` : ""}. Open setup`}
              >
                <span aria-hidden="true" className={`h-3 w-3 shrink-0 border-2 ${modelStatus === "error" ? "border-destructive bg-destructive" : `border-black ${connected ? "bg-black" : ""}`}`} />
                <span className="truncate">{statusText}</span>{" "}
                {connected && <span className="truncate font-normal text-gray-600 max-md:hidden">{aiConfig.model}</span>}
              </Button>
            </div>
            <ChatActions
              answering={isProcessing}
              onNewChat={handleNewChat}
              onStartOver={() => void handleDeleteEverything()}
              onSelectQuestion={(question) => {
                setInput(question)
                inputRef.current?.focus()
              }}
            />
          </header>
          <ChatInterface
            input={input}
            setInput={setInput}
            inputRef={inputRef}
            restoring={!sessionRestored}
            queue={queue}
            onAsk={(question, options) => void handleSendMessage(question, options)}
            onStop={handleStop}
            onConnect={() => openPanel("settings", "provider-key")}
            onPickFiles={pickFiles}
            onSample={() => void addSample()}
          />
        </main>
        <SourceViewer />

        <DropZone onFiles={queue.add} />
        <Notifications />
        <ConfirmHost />
      </div>
    </ErrorBoundary>
  )
}
