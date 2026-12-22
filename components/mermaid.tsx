"use client"

import { useEffect, useId, useRef } from "react"

interface MermaidProps {
  chart: string
}

/** Loaded with the first diagram: the library is far larger than the rest of the chat. */
let library: Promise<typeof import("mermaid").default> | null = null
function loadMermaid() {
  library ??= import("mermaid").then(
    ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict", suppressErrorRendering: true })
      return mermaid
    },
    (error) => {
      library = null
      throw error
    },
  )
  return library
}

export default function Mermaid({ chart }: MermaidProps) {
  const ref = useRef<HTMLDivElement>(null)
  const renderCountRef = useRef(0)
  const rawId = useId().replace(/[:]/g, "")

  useEffect(() => {
    let cancelled = false
    if (!ref.current) return

    renderCountRef.current += 1
    const renderId = `mermaid-${rawId}-${renderCountRef.current}`

    ;(async () => {
      try {
        const mermaid = await loadMermaid()
        const { svg, bindFunctions } = await mermaid.render(renderId, chart)
        if (cancelled || !ref.current) return
        ref.current.innerHTML = svg
        bindFunctions?.(ref.current)
      } catch (err) {
        console.error("Mermaid render error", err)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [chart, rawId])

  return <div ref={ref} className="my-4 overflow-x-auto" />
}
