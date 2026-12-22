"use client"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ImageTools } from "@/hooks/use-image-tools"
import { getImageLibrary, type ImageRef, type LibraryImage } from "@/lib/image-library"
import type { ImageMatching } from "@/lib/pipeline-settings"
import { useAppStore } from "@/lib/store"
import { LOCAL_MODEL_DOWNLOAD_MB } from "@/lib/visual-embed"
import Image from "next/image"
import { X } from "lucide-react"
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react"

const NO_IMAGES: LibraryImage[] = []

function useObjectUrl(blob: Blob | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) return
    const next = URL.createObjectURL(blob)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL must be created and revoked with the effect
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return blob ? url : null
}

function Picture({ image, className }: { image: LibraryImage; className: string }) {
  const url = useObjectUrl(image.blob)
  return url ? (
    <Image src={url} alt={image.label} width={image.width} height={image.height} className={className} unoptimized />
  ) : (
    <span className={className} />
  )
}

function Thumbnail({ image, onOpen }: { image: LibraryImage; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open picture: ${image.label}`}
      className="block w-full border border-gray-300 bg-white text-left hover:border-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
    >
      <Picture image={image} className="block h-20 w-full object-contain p-1" />
      <span className="block truncate border-t border-gray-200 px-1.5 py-1 text-[11px] text-gray-600">
        {image.page ? `Page ${image.page}` : image.label}
      </span>
    </button>
  )
}

function Viewer({ image, onClose }: { image: LibraryImage | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    if (image) dialog.current?.showModal()
  }, [image])
  if (!image) return null
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-auto border-2 border-black bg-white p-0 text-black backdrop:bg-black/60"
    >
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="break-words text-base font-semibold">{image.label}</h2>
            <p className="break-words text-sm text-gray-600">
              {image.documentName}
              {image.page ? `, page ${image.page}` : ""}
            </p>
          </div>
          <Button variant="outline" size="sm" aria-label="Close" className="shrink-0 rounded-none border-2 border-black" onClick={() => dialog.current?.close()}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <Picture image={image} className="mx-auto h-auto max-h-[60dvh] w-auto max-w-full" />
        {image.description && <p className="whitespace-pre-wrap text-sm text-gray-700">{image.description}</p>}
      </div>
    </dialog>
  )
}

/** Pictures next to an answer. Ones whose document is gone are left out. */
export function AnswerImages({ images }: { images: ImageRef[] }) {
  const library = getImageLibrary()
  const loaded = useSyncExternalStore(library.subscribe, library.getSnapshot, () => NO_IMAGES)
  const [open, setOpen] = useState<LibraryImage | null>(null)
  const found = images.flatMap((ref) => loaded.find((image) => image.id === ref.id) ?? [])
  if (found.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="font-mono text-[11px] uppercase tracking-wider text-gray-500">Related pictures</p>
      <div className="grid grid-cols-3 gap-2">
        {found.map((image) => (
          <Thumbnail key={image.id} image={image} onOpen={() => setOpen(image)} />
        ))}
      </div>
      <Viewer image={open} onClose={() => setOpen(null)} />
    </div>
  )
}

const MATCHING: Array<{ value: ImageMatching; name: string; note: string }> = [
  { value: "off", name: "Off", note: "Pictures are found through the text around them and their descriptions." },
  {
    value: "local",
    name: "In this browser (CLIP)",
    note: `No key needed. Downloads a ${LOCAL_MODEL_DOWNLOAD_MB} MB model from Hugging Face once, with code from jsDelivr. Your pictures stay on this device.`,
  },
  { value: "googleai", name: "Google Gemini", note: "Sends your pictures and questions to Google. Not tested with a real key." },
  { value: "voyage", name: "Voyage AI", note: "Sends your pictures and questions to Voyage AI. Not tested with a real key." },
  { value: "cohere", name: "Cohere", note: "Sends your pictures and questions to Cohere. Not tested with a real key." },
]

const plural = (n: number) => `${n} ${n === 1 ? "picture" : "pictures"}`

export function DocumentImages({ tools }: { tools: ImageTools }) {
  const { aiConfig, modelStatus, pipeline, setPipeline, visualApiKey, setVisualApiKey } = useAppStore()
  const [open, setOpen] = useState<LibraryImage | null>(null)
  const [showAll, setShowAll] = useState(false)
  const { images, job, undescribed, unmatched } = tools
  if (images.length === 0) return null

  const shown = showAll ? images : images.slice(0, 6)
  const mode = MATCHING.find((option) => option.value === pipeline.imageMatching) ?? MATCHING[0]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {shown.map((image) => (
          <Thumbnail key={image.id} image={image} onOpen={() => setOpen(image)} />
        ))}
      </div>
      {images.length > 6 && (
        <Button variant="ghost" size="sm" className="w-full rounded-none text-xs" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${images.length}`}
        </Button>
      )}

      {job ? (
        <div className="space-y-2" role="status">
          <p className="text-xs">
            {job.kind === "describe" ? "Describing" : "Preparing"} pictures: {job.done} of {job.total}
          </p>
          <Progress value={(job.done / job.total) * 100} className="h-2" />
          <Button variant="outline" size="sm" onClick={tools.stop} className="w-full rounded-none border-2 border-black">
            Stop
          </Button>
        </div>
      ) : (
        <>
          {undescribed.length > 0 && (
            <div className="space-y-2">
              <Button
                variant="outline"
                size="sm"
                disabled={modelStatus !== "ready"}
                onClick={() => void tools.describe()}
                className="w-full rounded-none border-2 border-black"
              >
                Describe {plural(undescribed.length)}
              </Button>
              <p className="text-xs text-gray-600">
                {modelStatus === "ready"
                  ? `Makes charts and photos searchable. Sends ${plural(undescribed.length)} to ${aiConfig.model}, one AI call each. The model must be able to see images.`
                  : "Connect an AI provider in Setup to describe pictures."}
              </p>
            </div>
          )}

          <div className="space-y-2">
            <span className="block text-xs text-gray-600" id="image-matching-label">Match pictures by how they look</span>
            <Select value={mode.value} onValueChange={(value) => setPipeline({ imageMatching: value as ImageMatching })}>
              <SelectTrigger aria-labelledby="image-matching-label" className="h-9 w-full rounded-none border-black text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MATCHING.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-600">{mode.note}</p>
            {mode.value !== "off" && mode.value !== "local" && (
              <Input
                type="password"
                autoComplete="off"
                aria-label={`${mode.name} API key`}
                placeholder={tools.needsKey || visualApiKey ? `${mode.name} API key` : "Using your Gemini key"}
                value={visualApiKey}
                onChange={(event) => setVisualApiKey(event.target.value.trim())}
                className="h-9 rounded-none border-black text-xs"
              />
            )}
            {unmatched.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => void tools.match()} className="w-full rounded-none border-2 border-black">
                Prepare {plural(unmatched.length)}
              </Button>
            )}
          </div>
        </>
      )}
      <Viewer image={open} onClose={() => setOpen(null)} />
    </div>
  )
}
