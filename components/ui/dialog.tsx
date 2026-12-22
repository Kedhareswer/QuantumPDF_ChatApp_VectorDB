"use client"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import * as React from "react"

interface ModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: React.ReactNode
  children?: React.ReactNode
  /** "side" is a full-height panel on the right; "center" is a centred box. */
  placement?: "center" | "side"
  /** For questions that need an answer: read out at once, and no close button. */
  alert?: boolean
  className?: string
}

/** The one dialog: focus is trapped inside, Escape closes it, focus returns to where it was. */
export function Modal({ open, onOpenChange, title, description, children, placement = "center", alert = false, className }: ModalProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:duration-200 data-[state=closed]:duration-150" />
        {/* Grid, not a translate: the entrance scale must not fight a centring transform. */}
        <div className={cn("pointer-events-none fixed inset-0 z-50 grid", placement === "center" ? "place-items-center p-4" : "justify-items-end")}>
          <DialogPrimitive.Content
            role={alert ? "alertdialog" : "dialog"}
            {...(!description && { "aria-describedby": undefined })}
            className={cn(
              "pointer-events-auto flex min-h-0 flex-col bg-white text-black ease-out focus-visible:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out",
              placement === "center"
                ? "max-h-[calc(100dvh-2rem)] w-full max-w-lg border-2 border-black shadow-hard data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.97] data-[state=open]:duration-200 data-[state=closed]:fade-out-0 data-[state=closed]:duration-150"
                : "h-dvh w-full max-w-sm border-black data-[state=open]:slide-in-from-right data-[state=open]:duration-300 data-[state=closed]:slide-out-to-right data-[state=closed]:duration-200 sm:border-l-2",
              className,
            )}
          >
            <div className="flex items-start justify-between gap-4 p-4 sm:p-6">
              <div className="min-w-0 space-y-1">
                <DialogPrimitive.Title className="text-lg font-bold leading-6">{title}</DialogPrimitive.Title>
                {description && <DialogPrimitive.Description className="text-sm text-gray-600">{description}</DialogPrimitive.Description>}
              </div>
              {!alert && (
                <DialogPrimitive.Close asChild>
                  <Button variant="ghost" size="icon" aria-label="Close" className="-mr-2 -mt-2 shrink-0">
                    <X />
                  </Button>
                </DialogPrimitive.Close>
              )}
            </div>
            {children}
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
