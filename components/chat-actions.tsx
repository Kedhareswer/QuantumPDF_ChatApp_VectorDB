"use client"

import { confirmAction } from "@/components/confirm-dialog"
import { HowItWorks } from "@/components/how-it-works"
import { QuestionHistory } from "@/components/question-history"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { exportChat } from "@/lib/chat-export"
import { installPrompt } from "@/lib/install-prompt"
import { buildShareUrl, toValidDate } from "@/lib/session-share"
import { useAppStore } from "@/lib/store"
import { CircleHelp, Download, FileDown, Link2, MoreHorizontal, Plus, Trash2 } from "lucide-react"
import { useState, useSyncExternalStore } from "react"

interface ChatActionsProps {
  answering: boolean
  onSelectQuestion: (question: string) => void
  onNewChat: () => void
  onStartOver: () => void
}

/** History, a new chat, and everything used less often in one menu. */
export function ChatActions({ answering, onSelectQuestion, onNewChat, onStartOver }: ChatActionsProps) {
  const { messages, documents, aiConfig, vectorDBConfig, addError } = useAppStore()
  const [help, setHelp] = useState(false)
  const installable = useSyncExternalStore(installPrompt.subscribe, installPrompt.isAvailable, () => false)
  const empty = messages.length === 0
  const locked = empty || answering

  const newChat = async () => {
    if (await confirmAction({ title: "Start a new chat?", message: "This conversation is deleted. Your documents stay.", action: "New chat" })) onNewChat()
  }
  const startOver = async () => {
    if (await confirmAction({ title: "Delete the chat and all documents?", message: "Everything you added is removed from this browser. This cannot be undone.", action: "Delete everything" })) onStartOver()
  }
  const save = (format: "markdown" | "pdf" | "json") => {
    try {
      if (!exportChat(format, { messages, documents, aiConfig, vectorDBConfig })) {
        addError({ type: "error", title: "The print window was blocked", message: "Allow pop-ups for this site and try again." })
      }
    } catch (error) {
      addError({ type: "error", title: "Export failed", message: error instanceof Error ? error.message : "The file could not be made." })
    }
  }
  const share = async () => {
    try {
      const url = buildShareUrl(window.location.origin, {
        id: `session-${Date.now()}`,
        createdAt: new Date().toISOString(),
        messages: messages.slice(-10).map(({ id, role, content, timestamp, sources }) => ({ id, role, content, timestamp: toValidDate(timestamp, new Date()).toISOString(), sources })),
        documentNames: documents.map((doc) => doc.name),
        summary: `Chat about ${documents.length} document(s)`,
      })
      await navigator.clipboard.writeText(url)
      addError({ type: "success", title: "Link copied", message: "The link itself holds the last 10 messages, so anyone who has it can read them." })
    } catch (error) {
      addError({ type: "error", title: "Could not make a link", message: error instanceof Error ? error.message : "The browser blocked the clipboard." })
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-2">
      <QuestionHistory onSelect={onSelectQuestion} />
      <Button variant="outline" className="max-sm:w-10 max-sm:px-0" onClick={() => void newChat()} disabled={locked} aria-label="New chat">
        <Plus aria-hidden="true" />
        <span className="max-sm:hidden">New chat</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label="More actions"><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem disabled={locked} onSelect={() => save("markdown")}><FileDown aria-hidden="true" /> Save chat as Markdown</DropdownMenuItem>
          <DropdownMenuItem disabled={locked} onSelect={() => save("pdf")}><FileDown aria-hidden="true" /> Print or save as PDF</DropdownMenuItem>
          <DropdownMenuItem disabled={locked} onSelect={() => save("json")}><FileDown aria-hidden="true" /> Save chat data (JSON)</DropdownMenuItem>
          <DropdownMenuItem disabled={locked} onSelect={() => void share()}><Link2 aria-hidden="true" /> Copy a link to this chat</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setHelp(true)}><CircleHelp aria-hidden="true" /> How it works</DropdownMenuItem>
          {installable && <DropdownMenuItem onSelect={() => void installPrompt.show()}><Download aria-hidden="true" /> Install as an app</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={answering || (empty && documents.length === 0)} onSelect={() => void startOver()}>
            <Trash2 aria-hidden="true" /> Delete chat and documents
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <HowItWorks open={help} onOpenChange={setHelp} />
    </div>
  )
}
