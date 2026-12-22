"use client"

import { useAppStore } from "@/lib/store"
import { useEffect } from "react"

const HOUR = 60 * 60 * 1000

/**
 * Registers sw.js and says when a newer version is waiting. The page is never reloaded by itself:
 * that would wipe a typed key or a question.
 */
export function ServiceWorkerRegistration() {
  const { addError } = useAppStore()
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return
    let cancelled = false
    let timer: ReturnType<typeof setInterval> | undefined
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        if (cancelled) return
        timer = setInterval(() => void registration.update().catch(() => {}), HOUR)
        registration.addEventListener("updatefound", () => {
          const worker = registration.installing
          worker?.addEventListener("statechange", () => {
            // Without a controller this is the first visit, not an update.
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              addError({ type: "info", title: "A new version is ready", message: "Reload the page when it suits you." })
            }
          })
        })
      })
      .catch((error) => !cancelled && console.error("Service worker registration failed:", error))
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [addError])
  return null
}
