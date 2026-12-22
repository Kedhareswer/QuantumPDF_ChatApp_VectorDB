"use client"

import { useEffect, useRef, useState } from "react"

/** Files can be dropped anywhere on the page. */
export function DropZone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const [over, setOver] = useState(false)
  const handler = useRef(onFiles)
  useEffect(() => {
    handler.current = onFiles
  })

  useEffect(() => {
    let depth = 0
    const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files")
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth++
      setOver(true)
    }
    const leave = (event: DragEvent) => {
      if (hasFiles(event) && --depth <= 0) {
        depth = 0
        setOver(false)
      }
    }
    const move = (event: DragEvent) => hasFiles(event) && event.preventDefault()
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setOver(false)
      handler.current([...(event.dataTransfer?.files ?? [])])
    }
    window.addEventListener("dragenter", enter)
    window.addEventListener("dragleave", leave)
    window.addEventListener("dragover", move)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragenter", enter)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("dragover", move)
      window.removeEventListener("drop", drop)
    }
  }, [])

  return (
    <div aria-hidden="true" className={`pointer-events-none fixed inset-0 z-[70] grid place-items-center bg-white/90 p-4 transition-opacity duration-150 ease-out ${over ? "" : "opacity-0"}`}>
      <p className="border-2 border-dashed border-black bg-white px-8 py-6 text-lg font-bold">Drop the files to add them</p>
    </div>
  )
}
