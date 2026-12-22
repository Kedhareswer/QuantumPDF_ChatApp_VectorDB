"use client"

import { QuickActionsLoadingSkeleton } from "@/components/skeleton-loaders"
import { Button } from "@/components/ui/button"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { useToast } from "@/hooks/use-toast"
import { encodeSharedSession, toValidDate } from "@/lib/session-share"
import { useAppStore } from "@/lib/store"
import { Download, FileText, Link2, Mail, RotateCcw, Share, Trash2 } from "lucide-react"
import { useState } from "react"

interface QuickActionsProps {
  onClearChat: () => void
  onNewSession: () => void
  disabled?: boolean
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function QuickActions({ onClearChat, onNewSession, disabled = false }: QuickActionsProps) {
  const { toast } = useToast()
  const { messages, documents, aiConfig, vectorDBConfig } = useAppStore()
  const [isExporting, setIsExporting] = useState(false)
  const [isSharing, setIsSharing] = useState(false)
  const hasSessionData = messages.length > 0 || documents.length > 0

  const handleExportChat = async (format: 'json' | 'markdown' | 'txt' | 'pdf') => {
    if (!messages.length) {
      toast({
        title: "No Chat to Export",
        description: "Start a conversation first to export chat history.",
        variant: "destructive"
      })
      return
    }

    setIsExporting(true)

    try {
      let content = ""
      let filename = `quantum-pdf-chat-${new Date().toISOString().split('T')[0]}`
      let mimeType = ""

      switch (format) {
        case 'json':
          content = JSON.stringify({
            exportedAt: new Date().toISOString(),
            chatSession: {
              messages: messages.map(msg => ({
                id: msg.id,
                role: msg.role,
                content: msg.content,
                timestamp: toValidDate(msg.timestamp).toISOString(),
                sources: msg.sources,
                metadata: msg.metadata
              })),
              documents: documents.map(doc => ({
                id: doc.id,
                name: doc.name,
                uploadedAt: toValidDate(doc.uploadedAt).toISOString(),
                chunks: doc.chunks.length,
                metadata: doc.metadata
              })),
              configuration: {
                aiProvider: aiConfig.provider,
                model: aiConfig.model,
                vectorDBType: vectorDBConfig.provider
              }
            }
          }, null, 2)
          filename += '.json'
          mimeType = 'application/json'
          break

        case 'markdown':
          content = `# QuantumPDF Chat Export\n\n`
          content += `**Exported:** ${new Date().toLocaleString()}\n`
          content += `**Documents:** ${documents.map(d => d.name).join(', ')}\n`
          content += `**AI Provider:** ${aiConfig.provider} (${aiConfig.model})\n\n`
          content += `---\n\n`
          
          messages.forEach((msg) => {
            content += `## ${msg.role === 'user' ? '👤 User' : '🤖 Assistant'} - ${toValidDate(msg.timestamp).toLocaleTimeString()}\n\n`
            content += `${msg.content}\n\n`
            
            if (msg.sources && msg.sources.length > 0) {
              content += `**Sources:**\n`
              msg.sources.forEach((source, i) => {
                content += `${i + 1}. ${String(source ?? "")}\n`
              })
              content += `\n`
            }
            
            if (msg.metadata) {
              content += `*Response time: ${msg.metadata.responseTime ?? 0}ms, Relevance: ${((msg.metadata.relevanceScore || 0) * 100).toFixed(1)}%*\n\n`
            }
            
            content += `---\n\n`
          })
          filename += '.md'
          mimeType = 'text/markdown'
          break

        case 'txt':
          content = `QUANTUM PDF CHAT EXPORT\n`
          content += `========================\n\n`
          content += `Exported: ${new Date().toLocaleString()}\n`
          content += `Documents: ${documents.map(d => d.name).join(', ')}\n`
          content += `AI Provider: ${aiConfig.provider} (${aiConfig.model})\n\n`
          
          messages.forEach((msg) => {
            content += `[${toValidDate(msg.timestamp).toLocaleTimeString()}] ${msg.role.toUpperCase()}:\n`
            content += `${msg.content}\n`
            
            if (msg.sources && msg.sources.length > 0) {
              content += `\nSOURCES:\n`
              msg.sources.forEach((source, i) => {
                content += `  ${i + 1}. ${String(source ?? "")}\n`
              })
            }
            content += `\n${'='.repeat(50)}\n\n`
          })
          filename += '.txt'
          mimeType = 'text/plain'
          break

        case 'pdf': {
          // Escape all interpolated text before writing into the print window DOM to prevent XSS.
          const htmlContent = `
            <!DOCTYPE html>
            <html>
            <head>
              <title>QuantumPDF Chat Export</title>
              <style>
                body { font-family: Arial, sans-serif; margin: 40px; line-height: 1.6; }
                .header { border-bottom: 2px solid #000; padding-bottom: 20px; margin-bottom: 30px; }
                .message { margin-bottom: 30px; padding: 20px; border: 1px solid #ddd; }
                .user { background-color: #f8f9fa; }
                .assistant { background-color: #e3f2fd; }
                .metadata { font-size: 12px; color: #666; margin-top: 10px; }
                .sources { background-color: #fff3cd; padding: 15px; margin-top: 15px; }
              </style>
            </head>
            <body>
              <div class="header">
                <h1>QuantumPDF Chat Export</h1>
                <p><strong>Exported:</strong> ${escapeHtml(new Date().toLocaleString())}</p>
                <p><strong>Documents:</strong> ${escapeHtml(documents.map(d => d.name).join(', '))}</p>
                <p><strong>AI Provider:</strong> ${escapeHtml(aiConfig.provider)} (${escapeHtml(aiConfig.model)})</p>
              </div>
              ${messages.map(msg => `
                <div class="message ${msg.role === 'user' ? 'user' : 'assistant'}">
                  <h3>${msg.role === 'user' ? '👤 User' : '🤖 Assistant'} - ${escapeHtml(toValidDate(msg.timestamp).toLocaleTimeString())}</h3>
                  <p>${escapeHtml(msg.content).replace(/\n/g, '<br>')}</p>
                  ${msg.sources && msg.sources.length > 0 ? `
                    <div class="sources">
                      <strong>Sources:</strong>
                      <ol>
                        ${msg.sources.map(source => `<li>${escapeHtml(source)}</li>`).join('')}
                      </ol>
                    </div>
                  ` : ''}
                  ${msg.metadata ? `
                    <div class="metadata">
                      Response time: ${escapeHtml(String(msg.metadata.responseTime ?? 0))}ms | 
                      Relevance: ${((msg.metadata.relevanceScore || 0) * 100).toFixed(1)}%
                    </div>
                  ` : ''}
                </div>
              `).join('')}
            </body>
            </html>
          `
          
          // Create a new window and print to PDF
          const printWindow = window.open('', '_blank')
          if (!printWindow) {
            toast({
              title: "Export Blocked",
              description: "Please allow pop-ups in your browser to export chat as PDF.",
              variant: "destructive"
            })
            return
          }
          printWindow.opener = null
          printWindow.document.write(htmlContent)
          printWindow.document.close()
          printWindow.focus()
          setTimeout(() => {
            if (!printWindow.closed) {
              printWindow.print()
              printWindow.close()
            }
          }, 500)
          
          toast({
            title: "PDF Export Initiated",
            description: "Print dialog opened. Choose 'Save as PDF' in your print options."
          })
          return
        }
      }

      // Create and download file
      const blob = new Blob([content], { type: mimeType })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      toast({
        title: "Chat Exported Successfully",
        description: `Downloaded as ${filename}`
      })
    } catch (error) {
      console.error('Export failed:', error)
      toast({
        title: "Export Failed",
        description: "An error occurred while exporting the chat.",
        variant: "destructive"
      })
    } finally {
      setIsExporting(false)
    }
  }

  const handleShareSession = async (method: 'link' | 'email' | 'clipboard') => {
    if (!messages.length) {
      toast({
        title: "No Session to Share",
        description: "Start a conversation first to share the session.",
        variant: "destructive"
      })
      return
    }

    setIsSharing(true)

    try {
      // Create a shareable session object
      const sessionData = {
        id: `session-${Date.now()}`,
        createdAt: new Date().toISOString(),
        messages: messages.slice(-10).map((msg) => ({
          id: msg.id,
          role: msg.role,
          content: msg.content,
          timestamp: toValidDate(msg.timestamp, new Date()).toISOString(),
          sources: msg.sources,
        })),
        documentNames: documents.map(d => d.name),
        summary: `Chat session with ${documents.length} document(s) using ${aiConfig.provider}`
      }

      const shareText = `🤖 QuantumPDF Chat Session

Documents: ${sessionData.documentNames.join(', ')}
AI Provider: ${aiConfig.provider} (${aiConfig.model})
Messages: ${sessionData.messages.length}
Created: ${new Date(sessionData.createdAt).toLocaleString()}

Recent conversation:
${sessionData.messages.slice(-3).map(msg => 
  `${msg.role === 'user' ? '👤' : '🤖'} ${msg.content.substring(0, 100)}${msg.content.length > 100 ? '...' : ''}`
).join('\n')}

Powered by QuantumPDF ChatApp`

      switch (method) {
        case 'clipboard':
          await navigator.clipboard.writeText(shareText)
          toast({
            title: "Session Copied to Clipboard",
            description: "Share the session details anywhere you like!"
          })
          break

        case 'email':
          const emailSubject = encodeURIComponent(`QuantumPDF Chat Session - ${sessionData.documentNames.join(', ')}`)
          const emailBody = encodeURIComponent(shareText)
          window.open(`mailto:?subject=${emailSubject}&body=${emailBody}`)
          break

        case 'link': {
          const encoded = encodeSharedSession(sessionData)
          await navigator.clipboard.writeText(`${window.location.origin}/?session=${encoded}`)
          
          toast({
            title: "Share Link Created",
            description: "Link copied to clipboard! Recipients can preview this chat transcript."
          })
          break
        }
      }
    } catch (error) {
      console.error('Share failed:', error)
      toast({
        title: "Sharing Failed",
        description: error instanceof Error ? error.message : "An error occurred while sharing the session.",
        variant: "destructive"
      })
    } finally {
      setIsSharing(false)
    }
  }

  if (isExporting || isSharing) {
    return <QuickActionsLoadingSkeleton />
  }

  return (
    <div className="flex items-center space-x-2">
      <Button
        size="sm"
        variant="outline"
        onClick={onClearChat}
        disabled={disabled && !hasSessionData}
        className="rounded-none border-2 border-black text-black hover:bg-black hover:text-white"
        title="Clear Chat History"
      >
        <Trash2 className="w-4 h-4" />
      </Button>

      <Button
        size="sm"
        variant="outline"
        onClick={onNewSession}
        disabled={disabled && !hasSessionData}
        className="rounded-none border-2 border-black text-black hover:bg-black hover:text-white"
        title="New Session"
      >
        <RotateCcw className="w-4 h-4" />
      </Button>

      {/* Export Dropdown */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
      <Button
        size="sm"
        variant="outline"
        disabled={!messages.length}
        className="rounded-none border-2 border-black text-black hover:bg-black hover:text-white"
        title="Export Chat"
      >
        <Download className="w-4 h-4" />
      </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel>Export Format</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => handleExportChat('json')}>
            <FileText className="w-4 h-4 mr-2" />
            JSON Data
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => handleExportChat('markdown')}>
            <FileText className="w-4 h-4 mr-2" />
            Markdown
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => handleExportChat('txt')}>
            <FileText className="w-4 h-4 mr-2" />
            Plain Text
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => handleExportChat('pdf')}>
            <FileText className="w-4 h-4 mr-2" />
            PDF (Print)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Share Dropdown */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
      <Button
        size="sm"
        variant="outline"
        disabled={!messages.length}
        className="rounded-none border-2 border-black text-black hover:bg-black hover:text-white"
        title="Share Session"
      >
        <Share className="w-4 h-4" />
      </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel>Share Options</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => handleShareSession('clipboard')}>
            <Link2 className="w-4 h-4 mr-2" />
            Copy to Clipboard
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => handleShareSession('email')}>
            <Mail className="w-4 h-4 mr-2" />
            Share via Email
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => handleShareSession('link')}>
            <Share className="w-4 h-4 mr-2" />
            Create Share Link
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
