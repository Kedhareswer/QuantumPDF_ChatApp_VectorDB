"use client"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Switch } from "@/components/ui/switch"
import { extensionOf, IMAGE_EXTENSIONS, SUPPORTED_EXTENSIONS } from "@/lib/supported-formats"
import { DocumentProcessor, type DocumentProcessingResult } from "@/lib/document-processor"
import { processImageFile } from "@/lib/image-document"
import { PdfDocumentProcessor, type PDFProcessingResult, type ProcessingProgress } from "@/lib/pdf-document-processor"
import { useAppStore, type Document } from "@/lib/store"
import type { ExtractedImage, MultimodalMetadata } from "@/types/multimodal-types"
import { AlertCircle, AlertTriangle, CheckCircle, FileText, Image as ImageIcon, Info, Loader2, RefreshCw, Upload, X } from "lucide-react"
import Image from "next/image"
import type React from "react"
import { useCallback, useRef, useState } from "react"

interface UnifiedPDFProcessorProps {
  onDocumentProcessed: (document: Document, images: ExtractedImage[]) => void | Promise<void>
}

/** Metadata fields from either processor; each is optional because only one variant has it. */
type ResultMetadata = Partial<Omit<PDFProcessingResult["metadata"], "documentType" | "title">> &
  Partial<Omit<DocumentProcessingResult["metadata"], "documentType" | "title" | "extractionQuality">> &
  Pick<PDFProcessingResult["metadata"], "processingMethod" | "processingTime" | "warnings" | "extractionQuality">

interface ProcessingStats {
  pages: number
  successfulPages: number
  failedPages: number
  processingTime: number
  extractionQuality: "high" | "medium" | "low"
  chunks: number
  method: string
  confidence: number
  ocrUsed: boolean
  ocrConfidence: number | null
  warnings: string[]
  format?: string
  wordCount?: number
  paragraphCount?: number
  multimodal?: MultimodalMetadata
  imagePreviewCount: number
  inlineImageCount: number
  tableCount: number
  equationCount: number
  previewImages: ExtractedImage[]
}

const isPdfFile = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")

/** Derived from the one supported-format list so the picker can't drift from validation. */
const isImageFile = (file: File) => IMAGE_EXTENSIONS.includes(extensionOf(file.name))

const ACCEPT_ATTR = [".pdf", ...[...SUPPORTED_EXTENSIONS, ...IMAGE_EXTENSIONS].map((e) => `.${e}`)].join(",")

export function UnifiedPDFProcessor({ onDocumentProcessed }: UnifiedPDFProcessorProps) {
  const { isProcessing, setIsProcessing, addError, pipeline } = useAppStore()

  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<ProcessingProgress | null>(null)
  const [processingMethod, setProcessingMethod] = useState<string | null>(null)
  const [processingStats, setProcessingStats] = useState<ProcessingStats | null>(null)
  const [retryCount, setRetryCount] = useState(0)
  const [useOCRFallback, setUseOCRFallback] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const pdfProcessor = useRef<PdfDocumentProcessor>(new PdfDocumentProcessor())
  const documentProcessor = useRef<DocumentProcessor>(new DocumentProcessor())

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    if (selectedFile) {
      validateAndSetFile(selectedFile)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()

    if (e.dataTransfer.files?.length) {
      const droppedFile = e.dataTransfer.files[0]
      validateAndSetFile(droppedFile)
    }
  }

  const validateAndSetFile = (selectedFile: File) => {
    const isPDF = isPdfFile(selectedFile)
    const isDocument = SUPPORTED_EXTENSIONS.includes(extensionOf(selectedFile.name)) || isImageFile(selectedFile)

    if (!isPDF && !isDocument) {
      setError("Please select a supported document file")
      setFile(null)
      addError({
        type: "error",
        title: "Invalid File Type",
        message:
          "Supported: PDF, Word (DOC/DOCX/ODT/RTF), PowerPoint (PPT/PPTX/ODP), Excel (XLS/XLSX/ODS), EPUB, CSV/TSV, pictures (PNG/JPG/WEBP)",
      })
      return
    }

    const maxSize = isPDF ? 100 * 1024 * 1024 : 50 * 1024 * 1024
    if (selectedFile.size > maxSize) {
      setError(`File size exceeds ${isPDF ? '100MB' : '50MB'} limit`)
      setFile(null)
      addError({
        type: "error",
        title: "File Too Large",
        message: `Please select a file smaller than ${isPDF ? '100MB' : '50MB'}`,
      })
      return
    }

    if (selectedFile.size === 0) {
      setError("Selected file is empty")
      setFile(null)
      addError({
        type: "error",
        title: "Empty File",
        message: "The selected file appears to be empty",
      })
      return
    }

    setFile(selectedFile)
    setError(null)
    setProgress(null)
    setProcessingStats(null)
    setRetryCount(0)
  }

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleRemoveFile = () => {
    setFile(null)
    setError(null)
    setProgress(null)
    setProcessingStats(null)
    setRetryCount(0)
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
  }

  const handleProcessFile = async () => {
    if (!file) return

    const isPDF = isPdfFile(file)

    try {
      setIsProcessing(true)
      setError(null)
      setProgress(null)
      setProcessingStats(null)

      const handleProgress = (progressUpdate: ProcessingProgress) => {
        setProgress(progressUpdate)
        if (progressUpdate.method) {
          setProcessingMethod(progressUpdate.method)
        }
      }

      const chunkSize = { maxChunkSize: pipeline.chunkSize, overlap: pipeline.chunkOverlap }
      const result: PDFProcessingResult | DocumentProcessingResult = isPDF
        // PDF: liteparse server route + client-side multimodal extractors
        ? await pdfProcessor.current.processFile(file, handleProgress, {
            enableOCR: useOCRFallback,
            ocrLanguage: pipeline.ocrLanguage,
            chunkSize,
          })
        : isImageFile(file)
        ? await processImageFile(file, handleProgress, { ocrLanguage: pipeline.ocrLanguage, chunkSize })
        // Everything else: anydoc wasm, in this tab
        : await documentProcessor.current.processFile(file, handleProgress, chunkSize)

      // Validate processing result
      if (!result.text || result.text.trim().length === 0) {
        throw new Error("No text content could be extracted from the document")
      }

      if (!result.chunks || result.chunks.length === 0) {
        throw new Error("No text chunks could be created from the document")
      }

      const meta: ResultMetadata = result.metadata

      // Create enhanced document object
      const document: Document = {
        id: Date.now().toString(),
        name: file.name,
        content: result.text,
        chunks: result.chunks,
        // Page each chunk starts on (PDFs only), so answers can cite [file, p.N]
        chunkPages: "chunkPages" in result ? result.chunkPages : undefined,
        chunkPageEnds: "chunkPageEnds" in result ? result.chunkPageEnds : undefined,
        // Heading / sheet each chunk sits under (non-PDF formats): [file, Section]
        chunkSections: "chunkSections" in result ? result.chunkSections : undefined,
        embeddings: [], // Will be generated by RAG engine
        uploadedAt: new Date(),
        metadata: {
          ...meta,
          // The pictures themselves go to the image library, not into every saved copy of the document.
          ...(meta.multimodal && { multimodal: { ...meta.multimodal, images: [] } }),
          fileSize: file.size,
          ...("advancedChunks" in result && result.advancedChunks
            ? { advancedChunks: result.advancedChunks }
            : {}),
        },
      }

      // Count inline images and page previews separately
      const pagePreviewCount = meta.multimodal?.images?.filter((img) => img.type === 'page-preview').length ?? 0
      const inlineImageCount = meta.multimodal?.images?.filter((img) => img.type !== 'page-preview').length ?? 0
      const tableCount = meta.multimodal?.summary.tableCount ?? 0
      const equationCount = meta.multimodal?.summary.equationCount ?? 0

      setProcessingStats({
        pages: meta.pages || meta.paragraphCount || 0,
        successfulPages: meta.successfulPages || 0,
        failedPages: meta.failedPages || 0,
        processingTime: meta.processingTime,
        extractionQuality: meta.extractionQuality,
        chunks: result.chunks.length,
        method: meta.processingMethod,
        confidence: meta.confidence || 100,
        ocrUsed: meta.ocrUsed ?? false,
        ocrConfidence: meta.ocrConfidence ?? null,
        warnings: meta.warnings || [],
        format: meta.format,
        wordCount: meta.wordCount,
        paragraphCount: meta.paragraphCount,
        multimodal: meta.multimodal,
        imagePreviewCount: pagePreviewCount,
        inlineImageCount: inlineImageCount,
        tableCount: tableCount,
        equationCount: equationCount,
        previewImages: meta.multimodal?.images?.slice(0, 3) ?? [],
      })

      await Promise.resolve(onDocumentProcessed(document, meta.multimodal?.images.filter((img) => img.type !== "page-preview") ?? []))

      const successMessage =
        meta.warnings.length > 0
          ? `Processed ${file.name} with ${meta.warnings.length} warnings`
          : `Successfully processed ${file.name}`

      addError({
        type: meta.warnings.length > 0 ? "warning" : "success",
        title: "Document Processed",
        message: `${successMessage} - ${result.chunks.length} chunks created`,
      })

      // Clear only the selected file input so processingStats & preview images remain visible.
      setFile(null)
      setError(null)
      setRetryCount(0)
      if (fileInputRef.current) {
        fileInputRef.current.value = ""
      }
    } catch (error) {
      console.error("Error processing document:", error)
      const errorMessage = error instanceof Error ? error.message : "Unknown error occurred"
      setError(`Failed to process document: ${errorMessage}`)

      addError({
        type: "error",
        title: "Processing Failed",
        message: errorMessage,
      })
    } finally {
      setIsProcessing(false)
      setProgress({ stage: "Processing complete", progress: 100 })
    }
  }

  const handleRetry = () => {
    if (file && retryCount < 3) {
      setRetryCount((prev) => prev + 1)
      setError(null)
      handleProcessFile()
    }
  }

  const handleAbortProcessing = () => {
    pdfProcessor.current.abort();
    documentProcessor.current.abort();
    setIsProcessing(false);
    setProgress(null);
    setError("Processing was cancelled by user");
  }

  const getProgressColor = useCallback(() => {
    if (!progress) return "bg-gray-200"
    if (progress.progress < 30) return "bg-yellow-500"
    if (progress.progress < 70) return "bg-blue-500"
    return "bg-green-500"
  }, [progress])

  const getQualityBadgeColor = (quality: string) => {
    switch (quality) {
      case "high":
        return "border-green-600 text-green-600 bg-green-50"
      case "medium":
        return "border-yellow-600 text-yellow-600 bg-yellow-50"
      case "low":
        return "border-red-600 text-red-600 bg-red-50"
      default:
        return "border-gray-600 text-gray-600 bg-gray-50"
    }
  }

  return (
    <div className="w-full max-w-4xl mx-auto">
      <Card className="shadow-lg">
        <CardHeader className="p-3 sm:p-6">
          <CardTitle className="flex items-center gap-2 text-base sm:text-lg md:text-xl">
            <FileText className="h-4 w-4 sm:h-5 sm:w-5" />
            <span className="text-sm sm:text-base md:text-lg">Document Processor</span>
          </CardTitle>
        </CardHeader>

      <CardContent className="p-2 sm:p-3 md:p-4">
        {/* File Upload Area */}
        <div
          className={`border-2 ${
            error ? "border-red-500" : file ? "border-green-500" : "border-gray-300"
          } border-dashed rounded-md p-3 sm:p-4 md:p-6 text-center cursor-pointer hover:bg-gray-50 transition-colors ${
            isProcessing ? "pointer-events-none opacity-50" : ""
          }`}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onClick={() => !isProcessing && fileInputRef.current?.click()}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept={ACCEPT_ATTR}
            className="hidden"
            disabled={isProcessing}
          />

            {file ? (
              <div className="flex flex-col items-center space-y-2 sm:space-y-3">
                <FileText className="w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 text-green-600" />
                <div className="text-center">
                  <p className="text-xs sm:text-sm font-medium break-words max-w-full px-2">{file.name}</p>
                  <p className="text-[10px] sm:text-xs text-gray-500">{(file.size / 1024 / 1024).toFixed(2)} MB</p>
                </div>
                {!isProcessing && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleRemoveFile()
                    }}
                    className="border-red-500 text-red-500 hover:bg-red-500 hover:text-white text-[10px] sm:text-xs h-7 sm:h-8 px-2 sm:px-3"
                  >
                    <X className="w-3 h-3 sm:w-4 sm:h-4 mr-1" /> Remove
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center space-y-2 sm:space-y-3">
                <Upload className="w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 text-gray-400" />
                <div className="text-center px-2">
                  <p className="text-xs sm:text-sm font-medium">Click or drag & drop to upload</p>
                  <p className="text-[10px] sm:text-xs text-gray-500 mt-1">PDF (100MB), Word, slides, sheets, EPUB and pictures (50MB)</p>
                </div>
              </div>
            )}
          </div>

          {file && isPdfFile(file) && (
            <div className="mt-4 flex items-center justify-between rounded-md border border-gray-200 bg-gray-50/50 px-3 py-2">
              <div className="text-left">
                <p className="text-xs sm:text-sm font-medium">Enable OCR fallback</p>
                <p className="text-[11px] sm:text-xs text-gray-500">
                  Use Optical Character Recognition when no selectable text is found (slower but unlocks scanned PDFs).
                </p>
              </div>
              <div className="flex items-center space-x-2">
                <span className={`text-xs font-medium ${useOCRFallback ? 'text-green-600' : 'text-gray-500'}`}>
                  {useOCRFallback ? 'ON' : 'OFF'}
                </span>
                <Switch
                  checked={useOCRFallback}
                  onCheckedChange={setUseOCRFallback}
                  disabled={isProcessing}
                  aria-label="Enable OCR fallback"
                />
              </div>
            </div>
          )}

          {/* Error Display */}
          {error && (
            <Alert className="mt-4" variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="flex items-center justify-between">
                <span>{error}</span>
                {file && retryCount < 3 && !isProcessing && (
                  <Button size="sm" variant="outline" onClick={handleRetry}>
                    <RefreshCw className="w-3 h-3 mr-1" />
                    Retry ({retryCount + 1}/3)
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* Processing Progress */}
          {progress && isProcessing && (
            <div className="mt-4 space-y-3">
              <div className="flex justify-between text-xs">
                <span className="font-medium">{progress.stage}</span>
                <span className="font-bold">{Math.round(progress.progress)}%</span>
              </div>
              <Progress value={progress.progress} className={`h-2 ${getProgressColor()}`} />

              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center space-x-2">
                  {processingMethod && (
                    <Badge variant="outline" className="text-xs">
                      {processingMethod}
                    </Badge>
                  )}
                  {retryCount > 0 && (
                    <Badge variant="outline" className="text-xs border-yellow-600 text-yellow-600">
                      Attempt {retryCount + 1}
                    </Badge>
                  )}
                  {progress.currentPage && progress.totalPages && (
                    <Badge variant="outline" className="text-xs">
                      Page {progress.currentPage}/{progress.totalPages}
                    </Badge>
                  )}
                  {processingStats?.ocrUsed && (
                    <Badge variant="outline" className="text-xs border-indigo-600 text-indigo-600">
                      OCR
                    </Badge>
                  )}
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleAbortProcessing}
                  className="text-xs border-red-500 text-red-500 hover:bg-red-500 hover:text-white"
                >
                  Cancel
                </Button>
              </div>

              {progress.details && <p className="text-xs text-gray-500 bg-gray-50 p-2 rounded">{progress.details}</p>}
            </div>
          )}

          {/* Processing Results */}
          {processingStats && !isProcessing && (
            <div className="mt-4 border border-gray-200 rounded-md p-4 bg-gray-50">
              <h4 className="font-medium mb-3 flex items-center">
                <CheckCircle className="w-4 h-4 mr-2 text-green-600" />
                Enhanced Processing Results
              </h4>
              <div className="grid grid-cols-2 gap-3 text-xs mb-4">
                <div className="flex justify-between">
                  <span>Pages:</span>
                  <span className="font-medium">{processingStats.pages}</span>
                </div>
                <div className="flex justify-between">
                  <span>Successful:</span>
                  <span className="font-medium text-green-600">{processingStats.successfulPages}</span>
                </div>
                <div className="flex justify-between">
                  <span>Failed:</span>
                  <span className="font-medium text-red-600">{processingStats.failedPages}</span>
                </div>
                <div className="flex justify-between">
                  <span>Chunks:</span>
                  <span className="font-medium">{processingStats.chunks}</span>
                </div>
                {processingStats.imagePreviewCount > 0 && (
                  <div className="flex justify-between">
                    <span>Page Previews:</span>
                    <span className="font-medium text-blue-600">{processingStats.imagePreviewCount}</span>
                  </div>
                )}
                {processingStats.inlineImageCount > 0 && (
                  <div className="flex justify-between">
                    <span>Inline Images:</span>
                    <span className="font-medium text-purple-600">{processingStats.inlineImageCount}</span>
                  </div>
                )}
                {processingStats.tableCount > 0 && (
                  <div className="flex justify-between">
                    <span>Tables:</span>
                    <span className="font-medium text-green-600">{processingStats.tableCount}</span>
                  </div>
                )}
                {processingStats.equationCount > 0 && (
                  <div className="flex justify-between">
                    <span>Equations:</span>
                    <span className="font-medium text-amber-600">{processingStats.equationCount}</span>
                  </div>
                )}
                {processingStats.ocrUsed && (
                  <div className="flex justify-between col-span-2">
                    <span>OCR Confidence:</span>
                    <span className="font-medium">
                      {typeof processingStats.ocrConfidence === "number"
                        ? `${processingStats.ocrConfidence.toFixed(1)}%`
                        : "N/A"}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Quality:</span>
                  <Badge
                    variant="outline"
                    className={`text-xs ${getQualityBadgeColor(processingStats.extractionQuality)}`}
                  >
                    {processingStats.extractionQuality.toUpperCase()}
                  </Badge>
                </div>
                <div className="flex justify-between">
                  <span>Confidence:</span>
                  <span className="font-medium">{processingStats.confidence?.toFixed(1)}%</span>
                </div>
                <div className="flex justify-between">
                  <span>Time:</span>
                  <span className="font-medium">{(processingStats.processingTime / 1000).toFixed(2)}s</span>
                </div>
                <div className="flex justify-between">
                  <span>Method:</span>
                  <span className="font-medium text-xs">{processingStats.method}</span>
                </div>
              </div>

              {processingStats.warnings && processingStats.warnings.length > 0 && (
                <div className="border-t border-gray-300 pt-3">
                  <h5 className="text-xs font-medium text-yellow-700 mb-2 flex items-center">
                    <AlertTriangle className="w-3 h-3 mr-1" />
                    Processing Warnings ({processingStats.warnings.length})
                  </h5>
                  <div className="space-y-1">
                    {processingStats.warnings.slice(0, 3).map((warning: string, index: number) => (
                      <p key={index} className="text-xs text-yellow-600 bg-yellow-50 p-1 rounded">
                        {warning}
                      </p>
                    ))}
                    {processingStats.warnings.length > 3 && (
                      <p className="text-xs text-gray-500">
                        ... and {processingStats.warnings.length - 3} more warnings
                      </p>
                    )}
                  </div>
                </div>
              )}

              {processingStats.previewImages && processingStats.previewImages.length > 0 && (
                <div className="border-t border-gray-300 pt-3 mt-3">
                  <h5 className="text-xs font-medium text-blue-700 mb-2 flex items-center">
                    <ImageIcon className="w-3 h-3 mr-1" />
                    {processingStats.imagePreviewCount > 0 ? "Page Previews" : "Extracted Images"} ({processingStats.previewImages.length})
                  </h5>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {processingStats.previewImages.map((preview: ExtractedImage) => (
                      <div key={preview.id} className="border rounded bg-white shadow-sm overflow-hidden">
                        <Image
                          src={preview.dataUrl}
                          alt={preview.altText || `Preview for page ${preview.pageNumber}`}
                          width={320}
                          height={96}
                          className="w-full h-24 object-cover"
                          unoptimized
                        />
                        <div className="text-[10px] sm:text-xs p-1 text-center text-gray-600">
                          {preview.pageNumber ? `Page ${preview.pageNumber}` : (preview.altText || "Image")}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>

        <CardFooter className="border-t border-gray-200 p-2 sm:p-3 md:p-4">
          <Button
            onClick={handleProcessFile}
            disabled={!file || isProcessing}
            className="w-full bg-black hover:bg-gray-800 text-white disabled:bg-gray-300 disabled:cursor-not-allowed text-xs sm:text-sm h-9 sm:h-10"
          >
            {isProcessing ? (
              <div className="flex items-center space-x-2">
                <Loader2 className="w-3 h-3 sm:w-4 sm:h-4 animate-spin" />
                <span className="text-[10px] sm:text-xs md:text-sm">Processing document...</span>
              </div>
            ) : (
              <span className="text-[10px] sm:text-xs md:text-sm">Process Document</span>
            )}
          </Button>
        </CardFooter>
      </Card>

      {/* Enhanced Processing Tips */}
      <div className="text-[10px] sm:text-xs text-gray-500 space-y-1 sm:space-y-2 bg-gray-50 p-2 sm:p-3 md:p-4 rounded-md mt-3">
        <h4 className="font-medium text-gray-700 mb-1 sm:mb-2 text-xs sm:text-sm">Supported Document Formats:</h4>
        <p className="flex items-center">
          <CheckCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3 mr-1 text-green-500 flex-shrink-0" />
          <span><strong>PDF:</strong> Advanced text extraction with OCR fallback for scanned documents</span>
        </p>
        <p className="flex items-center">
          <CheckCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3 mr-1 text-green-500 flex-shrink-0" />
          <span><strong>Word (DOC/DOCX/ODT/RTF):</strong> Headings, tables, lists and footnotes preserved as Markdown</span>
        </p>
        <p className="flex items-center">
          <CheckCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3 mr-1 text-green-500 flex-shrink-0" />
          <span><strong>Slides (PPT/PPTX/ODP) &amp; EPUB:</strong> Full text and structure extraction</span>
        </p>
        <p className="flex items-center">
          <CheckCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3 mr-1 text-green-500 flex-shrink-0" />
          <span><strong>Spreadsheets (XLS/XLSX/ODS/CSV/TSV):</strong> Table data extraction with multi-sheet support</span>
        </p>
        <p className="flex items-center">
          <Info className="w-2.5 h-2.5 sm:w-3 sm:h-3 mr-1 text-blue-500 flex-shrink-0" />
          <span>Intelligent chunking with semantic splitting for all formats</span>
        </p>
        <p className="flex items-center">
          <Info className="w-2.5 h-2.5 sm:w-3 sm:h-3 mr-1 text-blue-500 flex-shrink-0" />
          <span>Quality assessment and confidence scoring</span>
        </p>
        </div>
  </div>
  )
}
