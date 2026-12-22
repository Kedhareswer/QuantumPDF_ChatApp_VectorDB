"use client"

import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Brain, Loader2, Upload, Zap } from "lucide-react"

// Enhanced Document Card Skeleton with processing states
export function DocumentCardSkeleton({ processingState = "idle" }: { processingState?: "idle" | "uploading" | "processing" | "embedding" }) {
  const getStateConfig = (state: string) => {
    switch (state) {
      case "uploading":
        return {
          text: "Uploading",
          cardClasses: "border-blue-200 bg-blue-50",
          borderClasses: "border-b border-blue-200",
          dotClasses: "bg-blue-500",
          textClasses: "text-blue-600",
          progressClasses: "bg-blue-500"
        }
      case "processing":
        return {
          text: "Processing",
          cardClasses: "border-yellow-200 bg-yellow-50",
          borderClasses: "border-b border-yellow-200",
          dotClasses: "bg-yellow-500",
          textClasses: "text-yellow-600",
          progressClasses: "bg-yellow-500"
        }
      case "embedding":
        return {
          text: "Embedding",
          cardClasses: "border-green-200 bg-green-50",
          borderClasses: "border-b border-green-200",
          dotClasses: "bg-green-500",
          textClasses: "text-green-600",
          progressClasses: "bg-green-500"
        }
      default:
        return {
          text: "Loading",
          cardClasses: "border-gray-200 bg-white",
          borderClasses: "border-b border-gray-200",
          dotClasses: "bg-gray-500",
          textClasses: "text-gray-600",
          progressClasses: "bg-gray-500"
        }
    }
  }

  const stateConfig = getStateConfig(processingState)

  return (
    <Card className={`border-2 ${stateConfig.cardClasses} transition-all duration-500`}>
      <CardHeader className={stateConfig.borderClasses}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 space-y-3">
            <div className="flex items-center space-x-3">
              <div className="relative">
                <Skeleton className="h-5 w-5" />
                {processingState !== 'idle' && (
                  <div className={`absolute -top-1 -right-1 w-2 h-2 ${stateConfig.dotClasses} rounded-full animate-pulse`}></div>
                )}
              </div>
              <div className="flex-1 space-y-1">
                <Skeleton className="h-5 w-48" />
                {processingState !== 'idle' && (
                  <div className={`text-xs ${stateConfig.textClasses} font-medium`}>{stateConfig.text}...</div>
                )}
              </div>
            </div>
            <div className="flex items-center space-x-4">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 w-16" />
            </div>
            
            {/* Processing progress bar */}
            {processingState !== 'idle' && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className={stateConfig.textClasses}>{stateConfig.text}</span>
                  <span className={stateConfig.textClasses}>∞</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-1.5">
                  <div className={`${stateConfig.progressClasses} h-1.5 rounded-full animate-pulse`} style={{width: "45%"}}></div>
                </div>
              </div>
            )}
          </div>
          <div className="flex space-x-2">
            <Skeleton className="h-8 w-8" />
            <Skeleton className="h-8 w-8" />
            <Skeleton className="h-8 w-8" />
          </div>
        </div>
      </CardHeader>
      
      {/* Additional content for processing states */}
      {processingState === "processing" && (
        <CardContent className="p-4">
          <div className="space-y-2">
            <div className="flex items-center space-x-2 text-sm text-yellow-700">
              <Zap className="w-4 h-4" />
              <span>Extracting text and generating chunks...</span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="text-center space-y-1">
                <Skeleton className="h-4 w-8 mx-auto" />
                <span className="text-yellow-600">Pages</span>
              </div>
              <div className="text-center space-y-1">
                <Skeleton className="h-4 w-8 mx-auto" />
                <span className="text-yellow-600">Chunks</span>
              </div>
              <div className="text-center space-y-1">
                <Skeleton className="h-4 w-8 mx-auto" />
                <span className="text-yellow-600">Words</span>
              </div>
            </div>
          </div>
        </CardContent>
      )}
      
      {processingState === "embedding" && (
        <CardContent className="p-4">
          <div className="space-y-2">
            <div className="flex items-center space-x-2 text-sm text-green-700">
              <Brain className="w-4 h-4" />
              <span>Generating AI embeddings...</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-green-600">Vector dimension: 1536</span>
              <span className="text-green-600">Progress: ∞%</span>
            </div>
          </div>
        </CardContent>
      )}
    </Card>
  )
}

// Enhanced Document Library Skeleton with multiple processing states
export function DocumentLibrarySkeleton({ hasDocuments = false, isProcessing = false }: { hasDocuments?: boolean, isProcessing?: boolean }) {
  return (
    <div className="space-y-6">
      {/* Stats Card */}
      <Card className="border-2 border-gray-200">
        <CardHeader className="border-b border-gray-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <Skeleton className="h-5 w-5" />
              <Skeleton className="h-5 w-40" />
            </div>
            <Skeleton className="h-5 w-5" />
          </div>
        </CardHeader>
        <CardContent className="p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="text-center space-y-2">
                <Skeleton className="h-8 w-12 mx-auto" />
                <Skeleton className="h-4 w-16 mx-auto" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Upload/Processing Area */}
      {isProcessing && (
        <Card className="border-2 border-blue-200 bg-blue-50">
          <CardContent className="p-6">
            <div className="flex items-center space-x-4">
              <Upload className="w-8 h-8 text-blue-600 animate-bounce" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-3 w-64" />
                <div className="w-full bg-blue-200 rounded-full h-2">
                  <div className="bg-blue-500 h-2 rounded-full animate-pulse" style={{width: "70%"}}></div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Documents List */}
      <div className="space-y-4">
        <Skeleton className="h-6 w-32" />
        <div className="space-y-4">
          {Array.from({ length: hasDocuments ? 3 : 1 }).map((_, i) => (
            <DocumentCardSkeleton 
              key={i} 
              processingState={isProcessing && i === 0 ? "processing" : "idle"}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

export function ConfigurationTestingSkeleton() {
  return (
    <Card className="border-2 border-blue-200 bg-blue-50">
      <CardContent className="p-4">
        <div className="flex items-center space-x-3">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-64" />
          </div>
        </div>
        <div className="mt-3 space-y-2">
          <div className="flex justify-between items-center">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-8" />
          </div>
          <Skeleton className="h-1 w-full" />
        </div>
      </CardContent>
    </Card>
  )
}

export function QuickActionsLoadingSkeleton() {
  return (
    <div className="flex items-center space-x-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="relative">
          <Skeleton className="h-8 w-8 rounded" />
          <div className="absolute inset-0 flex items-center justify-center">
            <div 
              className="w-1 h-1 bg-blue-600 rounded-full animate-pulse"
              style={{ animationDelay: `${i * 0.1}s` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

export function BulkExportLoadingSkeleton() {
  return (
    <Card className="border-2 border-blue-200 bg-blue-50">
      <CardContent className="p-6">
        <div className="text-center space-y-4">
          <Loader2 className="w-8 h-8 animate-spin mx-auto text-blue-600" />
          <div className="space-y-2">
            <Skeleton className="h-5 w-48 mx-auto" />
            <Skeleton className="h-4 w-64 mx-auto" />
          </div>
          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-12" />
            </div>
            <Skeleton className="h-2 w-full" />
          </div>
          <div className="grid grid-cols-3 gap-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="text-center space-y-1">
                <Skeleton className="h-6 w-8 mx-auto" />
                <Skeleton className="h-3 w-16 mx-auto" />
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

export function VectorDatabaseLoadingSkeleton() {
  return (
    <Card className="border-2 border-yellow-200 bg-yellow-50">
      <CardContent className="p-4">
        <div className="flex items-center space-x-3">
          <Loader2 className="w-5 h-5 animate-spin text-yellow-600" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-64" />
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="text-center space-y-2">
              <Skeleton className="h-8 w-12 mx-auto" />
              <Skeleton className="h-3 w-16 mx-auto" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
