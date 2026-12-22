"use client"

import { useEffect, useId, useRef } from "react"
import mermaid from "mermaid"

interface MermaidProps {
  chart: string
}

let mermaidInitialized = false

export default function Mermaid({ chart }: MermaidProps) {
  const ref = useRef<HTMLDivElement>(null)
  const renderCountRef = useRef(0)
  const rawId = useId().replace(/[:]/g, "")

  useEffect(() => {
    let cancelled = false
    if (!ref.current) return
    if (!mermaidInitialized) {
      mermaid.initialize({
        startOnLoad: false,
        theme: "neutral",
        securityLevel: "strict",
        suppressErrorRendering: true,
      })
      mermaidInitialized = true
    }

    renderCountRef.current += 1
    const renderId = `mermaid-${rawId}-${renderCountRef.current}`

    ;(async () => {
      try {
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
