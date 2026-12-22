"use client"

import { Button } from "@/components/ui/button"
import { Modal } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ImageTools } from "@/hooks/use-image-tools"
import { getImageLibrary, type ImageRef, type LibraryImage } from "@/lib/image-library"
import type { ImageMatching } from "@/lib/pipeline-settings"
import { useAppStore } from "@/lib/store"
import { LOCAL_MODEL_DOWNLOAD_MB } from "@/lib/visual-embed"
import Image from "next/image"
import { useEffect, useState, useSyncExternalStore } from "react"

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
      className="block w-full border-2 border-gray-300 bg-white text-left transition-colors duration-150 hover:border-black focus-visible:outline-black"
    >
      <Picture image={image} className="block h-20 w-full object-contain p-1" />
      <span className="block truncate border-t border-gray-200 px-2 py-1 text-xs text-gray-600">
        {image.page ? `Page ${image.page}` : image.label}
      </span>
    </button>
  )
}

/** The last picture stays rendered while the dialog fades out. */
function Viewer({ image, open, onClose }: { image: LibraryImage | null; open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={image?.label ?? ""}
      description={image && `${image.documentName}${image.page ? `, page ${image.page}` : ""}`}
      className="max-w-3xl [overflow-wrap:anywhere]"
    >
      {image && (
        <div className="min-h-0 space-y-4 overflow-y-auto border-t-2 border-black p-4 sm:p-6">
          <Picture image={image} className="mx-auto h-auto max-h-[60dvh] w-auto max-w-full" />
          {image.description && <p className="whitespace-pre-wrap text-sm text-gray-700">{image.description}</p>}
        </div>
      )}
    </Modal>
  )
}

function useViewer() {
  const [image, setImage] = useState<LibraryImage | null>(null)
  const [open, setOpen] = useState(false)
  return {
    show: (next: LibraryImage) => {
      setImage(next)
      setOpen(true)
    },
    viewer: <Viewer image={image} open={open} onClose={() => setOpen(false)} />,
  }
}

/** Pictures next to an answer. Ones whose document is gone are left out. */
export function AnswerImages({ images }: { images: ImageRef[] }) {
  const library = getImageLibrary()
  const loaded = useSyncExternalStore(library.subscribe, library.getSnapshot, () => NO_IMAGES)
  const { show, viewer } = useViewer()
  const found = images.flatMap((ref) => loaded.find((image) => image.id === ref.id) ?? [])
  if (found.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="label-mono">Related pictures</p>
      <div className="grid grid-cols-3 gap-2">
        {found.map((image) => (
          <Thumbnail key={image.id} image={image} onOpen={() => show(image)} />
        ))}
      </div>
      {viewer}
    </div>
  )
}

const MATCHING: Array<{ value: ImageMatching; name: string; note: string }> = [
  { value: "off", name: "Off", note: "Pictures are found through the text around them and their descriptions." },
  {
    value: "local",
    name: "In this browser",
    note: `No key needed. Downloads a ${LOCAL_MODEL_DOWNLOAD_MB} MB model from Hugging Face once, with code from jsDelivr. Your pictures stay on this device.`,
  },
  { value: "googleai", name: "Google Gemini", note: "Sends your pictures and questions to Google. Not tested with a real key." },
  { value: "voyage", name: "Voyage AI", note: "Sends your pictures and questions to Voyage AI. Not tested with a real key." },
  { value: "cohere", name: "Cohere", note: "Sends your pictures and questions to Cohere. Not tested with a real key." },
]

const plural = (n: number) => `${n} ${n === 1 ? "picture" : "pictures"}`

export function DocumentImages({ tools }: { tools: ImageTools }) {
  const { aiConfig, modelStatus, pipeline, setPipeline, visualApiKey, setVisualApiKey } = useAppStore()
  const { show, viewer } = useViewer()
  const [showAll, setShowAll] = useState(false)
  const { images, job, undescribed, unmatched } = tools
  if (images.length === 0) return null

  const shown = showAll ? images : images.slice(0, 6)
  const mode = MATCHING.find((option) => option.value === pipeline.imageMatching) ?? MATCHING[0]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {shown.map((image) => (
          <Thumbnail key={image.id} image={image} onOpen={() => show(image)} />
        ))}
      </div>
      {images.length > 6 && (
        <Button variant="ghost" className="w-full" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${images.length}`}
        </Button>
      )}

      {job ? (
        <div className="space-y-2" role="status">
          <p className="text-xs">
            {job.kind === "describe" ? "Describing" : "Preparing"} pictures: {job.done} of {job.total}
          </p>
          <Progress aria-label="Picture progress" value={(job.done / job.total) * 100} className="h-2" />
          <Button variant="outline" onClick={tools.stop} className="w-full">
            Stop
          </Button>
        </div>
      ) : (
        <>
          {undescribed.length > 0 && (
            <div className="space-y-2">
              <Button
                variant="outline"
                disabled={modelStatus !== "ready"}
                onClick={() => void tools.describe()}
                className="w-full"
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
            <span className="block text-sm font-medium" id="image-matching-label">Match pictures by how they look</span>
            <Select value={mode.value} onValueChange={(value) => setPipeline({ imageMatching: value as ImageMatching })}>
              <SelectTrigger aria-labelledby="image-matching-label">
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
               
              />
            )}
            {unmatched.length > 0 && (
              <Button variant="outline" onClick={() => void tools.match()} className="w-full">
                Prepare {plural(unmatched.length)}
              </Button>
            )}
          </div>
        </>
      )}
      {viewer}
    </div>
  )
}
