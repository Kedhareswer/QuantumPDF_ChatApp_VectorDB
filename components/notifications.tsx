"use client"

import { Button } from "@/components/ui/button"
import { useAppStore } from "@/lib/store"
import { Check, Info, TriangleAlert, X } from "lucide-react"

const ICONS = { error: TriangleAlert, warning: TriangleAlert, info: Info, success: Check }

/** Short messages under the header, clear of its buttons. The regions stay mounted so screen readers announce changes. */
export function Notifications() {
  const { errors, removeError } = useAppStore()
  return (
    <div
      role="region"
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-4 top-[4.75rem] z-[60] flex flex-col gap-2 sm:left-auto sm:w-96"
    >
      {(["assertive", "polite"] as const).map((live) => (
        <div key={live} aria-live={live} className="flex flex-col gap-2 empty:hidden">
          {errors
            .filter((item) => (item.type === "error") === (live === "assertive"))
            .slice(-3)
            .map((item) => {
              const Icon = ICONS[item.type]
              return (
                <div
                  key={item.id}
                  className={`pointer-events-auto flex items-start gap-3 border-2 bg-white p-3 text-black shadow-hard animate-in fade-in-0 slide-in-from-top-2 duration-200 ease-out ${item.type === "error" ? "border-destructive" : "border-black"}`}
                >
                  <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${item.type === "error" ? "text-destructive" : ""}`} />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-semibold">{item.title}</p>
                    {item.message && <p className="break-words text-gray-700">{item.message}</p>}
                  </div>
                  <Button variant="ghost" size="icon" aria-label={`Dismiss: ${item.title}`} className="-mr-1 -mt-1 h-8 w-8 shrink-0" onClick={() => removeError(item.id)}>
                    <X />
                  </Button>
                </div>
              )
            })}
        </div>
      ))}
    </div>
  )
}
