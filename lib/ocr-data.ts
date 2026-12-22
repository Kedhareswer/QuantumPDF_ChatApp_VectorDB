/**
 * Server-only: Tesseract language files for OCR. They are 1-3 MB each and only
 * needed for scans, so they are fetched on first use and kept in the temp folder
 * for as long as the server instance lives.
 */
import { mkdir, rename, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"

const SOURCE = "https://cdn.jsdelivr.net/npm/@tesseract.js-data"
const VERSION = "1.0.0"
const pending = new Map<string, Promise<void>>()

async function download(folder: string, language: string): Promise<void> {
  const target = join(folder, `${language}.traineddata`)
  if (await stat(target).then((s) => s.size > 0, () => false)) return
  const response = await fetch(`${SOURCE}/${language}@${VERSION}/4.0.0_best_int/${language}.traineddata.gz`, {
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`OCR language "${language}" is not available (HTTP ${response.status})`)
  const data = gunzipSync(Buffer.from(await response.arrayBuffer()))
  // Written aside and moved into place: another request must never read half a file.
  const partial = `${target}.${process.pid}.${Date.now()}`
  await writeFile(partial, data)
  await rename(partial, target)
}

/** Folder holding the data for `languages` ("eng" or "eng+deu"). */
export async function ensureOcrData(languages: string): Promise<string> {
  const names = languages.split("+")
  // The names end up in a URL and a file path.
  if (!names.every((name) => /^[a-zA-Z_]{3,12}$/.test(name))) throw new Error("Unknown OCR language")
  const folder = join(tmpdir(), "quantum-pdf-tessdata")
  await mkdir(folder, { recursive: true })
  await Promise.all(
    names.map((name) => {
      let task = pending.get(name)
      if (!task) {
        task = download(folder, name).finally(() => pending.delete(name))
        pending.set(name, task)
      }
      return task
    }),
  )
  return folder
}
