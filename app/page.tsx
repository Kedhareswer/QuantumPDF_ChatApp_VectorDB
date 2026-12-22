"use client"

import { logger } from "@/lib/logger"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
    Activity,
    ChevronLeft,
    ChevronRight,
    FileText,
    Menu,
    Settings,
    X
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { ChatInterface } from "@/components/chat-interface"
import { DocumentImages } from "@/components/document-images"
import { DocumentLibrary } from "@/components/document-library"
import { ErrorBoundary } from "@/components/error-boundary"
import { ErrorHandler } from "@/components/error-handler"
import { OnboardingTour } from "@/components/onboarding-tour"
import { SystemStatus } from "@/components/system-status"
import { UnifiedConfiguration, type TestConnectionResult } from "@/components/unified-configuration"
import { UnifiedPDFProcessor } from "@/components/unified-pdf-processor"
import { AIClient, isAbortError, type AIConfig } from "@/lib/ai-client"
import { prefetchAnydoc } from "@/lib/anydoc-client"
import { useImageTools } from "@/hooks/use-image-tools"
import { describedImagePassage, getImageLibrary, imageLabel } from "@/lib/image-library"
import { RAGEngine, type PipelinePhase } from "@/lib/rag-engine"
import { SessionPersistence, createIndexedDBStore } from "@/lib/session-persistence"
import { parseSharedSession, readSharedParam } from "@/lib/session-share"
import { useAppStore, type Document } from "@/lib/store"
import type { VectorDBConfig, VectorDocument } from "@/lib/vector-database-types"
import { VectorDatabaseClient } from "@/lib/vector-database-client"
import type { ExtractedImage } from "@/types/multimodal-types"

const SIDEBAR_TAB_CLASS =
  "rounded-none h-10 gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-600 hover:text-black data-[state=active]:bg-black data-[state=active]:text-white data-[state=active]:shadow-none"
const SIDEBAR_HEADING_CLASS = "font-mono text-[11px] font-bold uppercase tracking-[0.15em] text-gray-500"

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

export default function QuantumPDFChatbot() {
  const {
    // State
    messages,
    documents,
    aiConfig,
    vectorDBConfig,
    isProcessing,
    modelStatus,
    activeTab,
    sidebarOpen,
    sidebarCollapsed,
    errors,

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
    removeError,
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
  const vectorDB = useMemo(() => new VectorDatabaseClient(vectorDBConfig), [vectorDBConfig])
  const vectorDBRef = useRef(vectorDB)
  useEffect(() => {
    vectorDBRef.current = vectorDB
  }, [vectorDB])
  const [embeddingStatus, setEmbeddingStatus] = useState<{
    active: boolean
    stage: "idle" | "embedding" | "indexing"
    documentName: string
    completed: number
    total: number
    textPreview: string
    startedAt: number | null
  }>({
    active: false,
    stage: "idle",
    documentName: "",
    completed: 0,
    total: 0,
    textPreview: "",
    startedAt: null,
  })

  // Check if chat is ready (RAG mode requires docs; direct chat mode only needs a ready provider).
  const abortRef = useRef<AbortController | null>(null)
  const handleStop = useCallback(() => abortRef.current?.abort(), [])

  const isChatReady = modelStatus === "ready" && documents.length > 0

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
          title: "Vector DB Sync Warning",
          message: `Re-embedded locally, but syncing to remote vector store failed: ${error instanceof Error ? error.message : "Unknown error"}`,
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
              title: "Shared Transcript Loaded",
              message: `Loaded ${parsed.messages.length} shared message(s) in preview mode. Your saved history is preserved.`,
            })
            setSessionRestored(true)
          }
          return
        }

        if (!cancelled) {
          addError({
            type: "error",
            title: "Invalid Share Link",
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
        setModelStatus("error")
        addError({
          type: "error",
          title: "RAG Engine Error",
          message: error instanceof Error ? error.message : "Failed to initialize RAG engine",
        })
      }
    }, 600)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [addError, aiConfig.apiKey, aiConfig.baseUrl, aiConfig.model, aiConfig.provider, embeddingKey, ragEngine, setModelStatus, syncReembeddedDocuments])

  useEffect(() => {
    // Initialize the (memoized) vector database client whenever it is recreated.
    vectorDB.initialize().catch((error) => {
      console.error("Failed to initialize vector database:", error)
      addError({
        type: "warning",
        title: "Vector DB Warning",
        message: `Using local storage: ${error.message}`,
      })
    })
  }, [vectorDB, addError])

  const handleSendMessage = async (content: string, options?: {
    showThinking?: boolean,
    complexityLevel?: 'simple' | 'normal' | 'complex',
    useContext?: boolean,
    documentIds?: string[]
  }) => {
    if ((options?.useContext ?? true) && !documents.length) {
      addError({
        type: "warning",
        title: "No Documents",
        message: "Please upload at least one document before chatting.",
      })
      setActiveTab("documents")
      return
    }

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
      .map((msg) => ({ role: msg.role, content: msg.content }))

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
      const showThinking = options?.showThinking || detectedComplexity === 'complex'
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
        showThinking,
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
      addError({ type: "error", title: "Chat Error", message })
    } finally {
      stopPainting()
      if (abortRef.current === controller) abortRef.current = null
      setIsProcessing(false)
    }
  }

  // Helper function to detect question complexity
  const detectQuestionComplexity = (question: string): 'simple' | 'normal' | 'complex' => {
    
    // Simple questions - direct factual queries
    if (/(what is|when|where|who|date|name|title)/i.test(question) && question.length < 50) {
      return 'simple'
    }
    
    // Complex questions - analysis, comparison, synthesis
    if (/(analyze|compare|evaluate|synthesize|implications|relationships|comprehensive|detailed analysis)/i.test(question) || 
        question.length > 150 ||
        (question.match(/\?/g) || []).length > 1) {
      return 'complex'
    }
    
    // Default to normal for everything else
    return 'normal'
  }

  const handleDocumentUpload = async (document: Document, images: ExtractedImage[] = []) => {
    try {
      const imagePassages = addAltTextPassages(document, images)
      logger.debug("=== Page: Document upload started ===")
      logger.debug("Received document:", {
        name: document.name,
        id: document.id,
        hasChunks: !!document.chunks,
        chunksLength: document.chunks?.length,
        hasEmbeddings: !!document.embeddings,
        embeddingsLength: document.embeddings?.length,
        uploadedAt: document.uploadedAt
      })

      // Check RAG engine status before adding document
      logger.debug("RAG Engine status before adding document:")
      logger.debug("- RAG Engine available:", !!ragEngine)
      logger.debug("- RAG Engine healthy:", ragEngine ? ragEngine.isHealthy() : false)
      if (ragEngine) {
        const status = ragEngine.getStatus()
        logger.debug("- RAG Engine initialized:", status.initialized)
        logger.debug("- Current document count:", status.documentCount)
        logger.debug("- Current provider:", status.currentProvider)
        logger.debug("- Current model:", status.currentModel)
      }

      logger.debug("🔄 Adding document to RAG engine...")
      setEmbeddingStatus({
        active: true,
        stage: "embedding",
        documentName: document.name || "document",
        completed: 0,
        total: Array.isArray(document.chunks) ? document.chunks.length : 0,
        textPreview: "",
        startedAt: Date.now(),
      })

      await ragEngine.addDocument(document, (progress) => {
        setEmbeddingStatus((prev) => ({
          ...prev,
          active: true,
          stage: "embedding",
          documentName: progress.documentName || prev.documentName,
          completed: progress.completed,
          total: progress.total,
          textPreview: progress.textPreview,
        }))
      })
      logger.debug("✅ Document successfully added to RAG engine")
      
      logger.debug("🔄 Adding document to store...")
      addDocument(document)
      if (rememberSession) void persistence.saveDocument(document)
      await getImageLibrary().add(document, images, imagePassages)
      logger.debug("✅ Document successfully added to store")

      // Add to vector database
      logger.debug("🔄 Preparing vector database documents...")
      const vectorDocuments = toVectorDocuments(document)
      logger.debug("- Vector documents prepared:", vectorDocuments.length)

      logger.debug("🔄 Adding documents to vector database...")
      setEmbeddingStatus((prev) => ({ ...prev, stage: "indexing" }))
      await vectorDB.addDocuments(vectorDocuments)
      logger.debug("✅ Documents successfully added to vector database")

      // If this is the first document and AI is configured, keep sidebar focused on docs
      if (documents.length === 0 && modelStatus === "ready") {
        logger.debug("🔄 First document added - keeping document tab active")
        setTimeout(() => setActiveTab("documents"), 1000)
      }

      // Final status check
      logger.debug("Final status after document upload:")
      if (ragEngine) {
        const finalStatus = ragEngine.getStatus()
        logger.debug("- RAG Engine document count:", finalStatus.documentCount)
        logger.debug("- RAG Engine total chunks:", finalStatus.totalChunks)
      }
      logger.debug("- Store document count:", documents.length + 1) // +1 because state update is async

      addError({
        type: "success",
        title: "Document Added",
        message: `Successfully processed ${document.name} with ${document.chunks?.length || 0} chunks`,
      })
      
      logger.debug("=== Page: Document upload completed successfully ===")
    } catch (error) {
      console.error("❌ Error in handleDocumentUpload:", error)
      console.error("Document that failed:", {
        name: document?.name,
        id: document?.id,
        hasChunks: !!document?.chunks,
        chunksLength: document?.chunks?.length,
        hasEmbeddings: !!document?.embeddings,
        embeddingsLength: document?.embeddings?.length
      })
      
      addError({
        type: "error",
        title: "Document Processing Failed",
        message: error instanceof Error ? error.message : "Unknown error",
      })
    } finally {
      setEmbeddingStatus((prev) => ({
        ...prev,
        active: false,
        stage: "idle",
        textPreview: "",
      }))
    }
  }

  const handleRemoveDocument = async (id: string) => {
    try {
      ragEngine.removeDocument(id)
      removeDocument(id)
      await getImageLibrary().removeDocument(id)
      await persistence.deleteDocument(id)
      await vectorDB.deleteDocument(id)

      addError({
        type: "info",
        title: "Document Removed",
        message: "Document has been removed from the system",
      })
    } catch (error) {
      console.error("Error removing document:", error)
      addError({
        type: "error",
        title: "Removal Failed",
        message: error instanceof Error ? error.message : "Unknown error",
      })
    }
  }

  const handleClearChat = () => {
    if (messages.length > 0 && window.confirm("Are you sure you want to clear the chat history?")) {
      setIsSharedPreview(false)
      clearMessages()
    }
  }

  const handleNewSession = () => {
    if (window.confirm("Start a new session? This will clear the current chat and documents.")) {
      setIsSharedPreview(false)
      clearMessages()
      clearDocuments()
      ragEngine.clearDocuments()
      void persistence.clear()
      void getImageLibrary().clear()
      vectorDB.clear().catch((error) => console.error("Failed to clear vector database:", error))
      setActiveTab("documents")
    }
  }


  /** Forget everything: saved IndexedDB data plus the documents and chat of this session. */
  const handleClearSavedData = async () => {
    setIsSharedPreview(false)
    await persistence.clear()
    await getImageLibrary().clear()
    ragEngine.clearDocuments()
    clearDocuments()
    clearMessages()
    vectorDB.clear().catch((error) => console.error("Failed to clear vector database:", error))
    addError({ type: "success", title: "Saved data cleared", message: "Documents and chat history were removed from this browser." })
  }

  const handleTestAI = async (config: AIConfig): Promise<TestConnectionResult> => {
    try {
      setModelStatus("loading")
      const { reembeddedDocuments } = await ragEngine.updateConfig(config)
      if (reembeddedDocuments > 0) {
        await syncReembeddedDocuments()
      }
      setModelStatus("ready")
      return { ok: true }
    } catch (error) {
      console.error("AI test failed:", error)
      setModelStatus("error")
      return { ok: false, error: error instanceof Error ? error.message : "Failed to connect to AI provider" }
    }
  }

  const handleTestVectorDB = async (config: VectorDBConfig): Promise<TestConnectionResult> => {
    try {
      const testDB = new VectorDatabaseClient(config)
      await testDB.initialize()
      const ok = await testDB.testConnection()
      return ok ? { ok: true } : { ok: false, error: "Connection test returned false. Check URL, index/collection, and API key." }
    } catch (error) {
      console.error("Vector DB test failed:", error)
      return { ok: false, error: error instanceof Error ? error.message : "Vector DB connection test failed" }
    }
  }

  const handleTabChange = (newTab: string) => {
    if (newTab !== activeTab) setActiveTab(newTab)
  }

  const sidebarTabValue = activeTab === "chat" ? "documents" : activeTab

  return (
    <ErrorBoundary>
      {/* h-dvh, not h-screen: on phones 100vh sits behind the browser toolbar and hides the chat input */}
      <div className="h-dvh overflow-hidden bg-gray-50 flex">
        {/* First-run product tour */}
        <OnboardingTour />

        {/* Error Handler */}
        <ErrorHandler errors={errors} onDismiss={removeError} />

        {/* Mobile menu button */}
        <Button
          variant="outline"
          size="sm"
          className="fixed top-4 left-4 z-50 lg:hidden border-2 border-black bg-white hover:bg-black hover:text-white"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-label="Toggle menu"
        >
          {sidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </Button>

        {/* Sidebar */}
        <aside
          className={`
          fixed lg:sticky inset-y-0 left-0 top-0 z-40
          ${sidebarCollapsed ? "lg:w-16" : "lg:w-80"}
          ${sidebarOpen ? "w-full sm:w-80 translate-x-0" : "w-full sm:w-80 -translate-x-full lg:translate-x-0"}
          transition-all duration-300 ease-in-out
          bg-white border-r-2 border-black flex flex-col h-dvh shrink-0
        `}
        >
          {/* Sidebar Header (max-lg:pl-16 clears the fixed mobile menu button) */}
          <div className="p-6 max-lg:pl-16 border-b-2 border-black bg-black text-white">
            <div className="flex items-center justify-between">
              {!sidebarCollapsed && (
                <div className="space-y-1">
                  <h1 className="font-bold text-xl">QUANTUM PDF</h1>
                  <p className="text-sm opacity-90">AI Document Analysis</p>
                </div>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="hidden lg:flex text-white hover:bg-white/20 p-2"
                onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              >
                {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
              </Button>
            </div>
          </div>

          {/* Sidebar Content */}
          <div className="flex-1 min-h-0 overflow-auto">
            {!sidebarCollapsed ? (
              <Tabs value={sidebarTabValue} onValueChange={handleTabChange} className="h-full flex flex-col">
                <TabsList className="grid w-auto h-auto grid-cols-3 m-4 p-0 gap-0 rounded-none border-2 border-black bg-white">
                  <TabsTrigger
                    value="documents"
                    data-tour="tab-documents"
                    className={SIDEBAR_TAB_CLASS}
                  >
                    <FileText className="w-4 h-4" />
                    <span>Docs</span>
                    {documents.length > 0 && (
                      <span className="font-mono text-[10px] leading-none px-1 py-0.5 border border-current">{documents.length}</span>
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="settings" data-tour="tab-settings" className={`${SIDEBAR_TAB_CLASS} border-x-2 border-black`}>
                    <Settings className="w-4 h-4" />
                    <span>Setup</span>
                  </TabsTrigger>
                  <TabsTrigger value="status" className={SIDEBAR_TAB_CLASS}>
                    <Activity className="w-4 h-4" />
                    <span>Status</span>
                  </TabsTrigger>
                </TabsList>

                <div className="flex-1 min-h-0 overflow-auto">
                  <TabsContent value="documents" className="h-full m-0 px-4 pb-4 overflow-auto">
                    <div className="space-y-6">
                      <section className="space-y-3">
                        <h2 className={SIDEBAR_HEADING_CLASS}>Upload</h2>
                        <UnifiedPDFProcessor onDocumentProcessed={handleDocumentUpload} />
                      </section>
                      <section className="space-y-3">
                        <h2 className={SIDEBAR_HEADING_CLASS}>Library</h2>
                        <DocumentLibrary documents={documents} onRemoveDocument={handleRemoveDocument} />
                      </section>
                      {imageTools.images.length > 0 && (
                        <section className="space-y-3">
                          <h2 className={SIDEBAR_HEADING_CLASS}>Pictures ({imageTools.images.length})</h2>
                          <DocumentImages tools={imageTools} />
                        </section>
                      )}
                    </div>
                  </TabsContent>

                  <TabsContent value="settings" className="h-full m-0 px-4 pb-4 overflow-auto">
                    <UnifiedConfiguration
                      onTestAI={handleTestAI}
                      onTestVectorDB={handleTestVectorDB}
                      onClearSavedData={handleClearSavedData}
                    />
                  </TabsContent>

                  <TabsContent value="status" className="h-full m-0 px-4 pb-4 overflow-auto">
                    <section className="space-y-3">
                      <h2 className={SIDEBAR_HEADING_CLASS}>System Monitor</h2>
                      <SystemStatus
                        modelStatus={modelStatus}
                        apiConfig={aiConfig}
                        vectorDBConfig={vectorDBConfig}
                        documents={documents}
                        messages={messages}
                        ragEngine={ragEngine ? ragEngine.getStatus() : {}}
                      />
                    </section>
                  </TabsContent>
                </div>
              </Tabs>
            ) : (
              // Collapsed sidebar
              <div className="p-4 space-y-4">
                <Button
                  variant={sidebarTabValue === "documents" ? "default" : "outline"}
                  size="sm"
                  data-tour="tab-documents"
                  className="w-full justify-center p-3"
                  onClick={() => handleTabChange("documents")}
                  aria-label="Documents"
                >
                  <FileText className="w-4 h-4" />
                </Button>
                <Button
                  variant={sidebarTabValue === "settings" ? "default" : "outline"}
                  size="sm"
                  data-tour="tab-settings"
                  className="w-full justify-center p-3"
                  onClick={() => handleTabChange("settings")}
                  aria-label="Settings"
                >
                  <Settings className="w-4 h-4" />
                </Button>
                <Button
                  variant={sidebarTabValue === "status" ? "default" : "outline"}
                  size="sm"
                  className="w-full justify-center p-3"
                  onClick={() => handleTabChange("status")}
                  aria-label="Status"
                >
                  <Activity className="w-4 h-4" />
                </Button>
              </div>
            )}
          </div>
        </aside>

        {/* Overlay for mobile */}
          <div
          className={`fixed inset-0 bg-black/50 z-30 lg:hidden transition-opacity ${sidebarOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />

        {/* Main Content */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 min-h-0 bg-white">
            <ChatInterface
              messages={messages}
              onSendMessage={handleSendMessage}
                onStop={handleStop}
              onAddMessage={addMessage}
              onClearChat={handleClearChat}
              onNewSession={handleNewSession}
              isProcessing={isProcessing}
              disabled={!isChatReady}
              canDirectChat={modelStatus === "ready"}
              ragEngine={ragEngine}
              documentContext={documents.map(d => d.chunks?.join('\n') || '').join('\n\n')}
              aiClient={modelStatus === 'ready' ? new AIClient(aiConfig) : undefined}
              embeddingStatus={embeddingStatus}
              isRestoring={!sessionRestored}
            />
          </div>
        </main>
      </div>
    </ErrorBoundary>
  )
}
