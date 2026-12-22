'use client'

import { logger } from "@/lib/logger"
import { useEffect } from 'react'

export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      process.env.NODE_ENV === 'production'
    ) {
      // Reload only when the user accepted an update. sw.js calls skipWaiting()
      // and clients.claim(), so `controllerchange` also fires on the very first
      // visit, when the new worker takes control of the page; reloading then
      // wiped whatever the user had started (e.g. a half-typed API key).
      let userAcceptedUpdate = false

      let updateInterval: ReturnType<typeof setInterval> | undefined
      let refreshing = false
      let cancelled = false

      const handleControllerChange = () => {
        if (userAcceptedUpdate && !refreshing) {
          refreshing = true
          window.location.reload()
        }
      }

      const handleMessage = (event: MessageEvent) => {
        logger.debug('Message from service worker:', event.data)
      }

      // Register service worker
      navigator.serviceWorker
        .register('/sw.js')
        .then((registration) => {
          if (cancelled) return
          logger.debug('Service Worker registered:', registration)

          // Check for updates periodically
          updateInterval = setInterval(() => {
            registration.update()
          }, 1000 * 60 * 60) // Check every hour

          // Handle updates
          registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing

            if (newWorker) {
              newWorker.addEventListener('statechange', () => {
                if (
                  newWorker.state === 'installed' &&
                  navigator.serviceWorker.controller
                ) {
                  // New service worker available
                  if (confirm('New version available! Reload to update?')) {
                    userAcceptedUpdate = true
                    newWorker.postMessage({ type: 'SKIP_WAITING' })
                  }
                }
              })
            }
          })
        })
        .catch((error) => {
          if (!cancelled) console.error('Service Worker registration failed:', error)
        })

      // Handle service worker updates
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange)

      // Listen for messages from service worker
      navigator.serviceWorker.addEventListener('message', handleMessage)

      return () => {
        cancelled = true
        if (updateInterval) clearInterval(updateInterval)
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange)
        navigator.serviceWorker.removeEventListener('message', handleMessage)
      }
    }
  }, [])

  // Development mode notification
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') {
      logger.debug(
        '%c⚠️ PWA Features',
        'color: orange; font-size: 14px; font-weight: bold',
        '\nService Worker is disabled in development mode.'
      )
      logger.debug(
        '%cTo test PWA features:',
        'color: blue; font-size: 12px',
        '\n1. Run: npm run build\n2. Run: npm start\n3. Open http://localhost:3000'
      )
    }
  }, [])

  return null
}

// Utility functions for interacting with service worker

export function clearCache() {
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' })
  }
}

export function cacheUrls(urls: string[]) {
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: 'CACHE_URLS',
      urls
    })
  }
}

export function checkForUpdates() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then((registration) => {
      registration.update()
    })
  }
}

export function unregisterServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then((registration) => {
      registration.unregister()
    })
  }
}
