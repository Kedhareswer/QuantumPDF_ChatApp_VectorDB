// CLIP in the browser: turns pictures and questions into comparable vectors.
// Loaded only when the user switches on local image matching. The library comes
// from a CDN at a pinned version, the model from Hugging Face.
// Imported on demand, not at the top: a failed download is then reported as an
// error, and the page's security policy checks it as a script, not as a worker.
const LIBRARY = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js"
const MODEL = "Xenova/clip-vit-base-patch32"
const PINNED = { revision: "6b7c523703ae26e39be4b03774966f8571c7f523" }
const once = (load) => {
  let promise
  return () => (promise ??= load().catch((error) => {
    promise = undefined
    throw error
  }))
}
const library = once(() => import(LIBRARY))
const text = once(async () => {
  const { AutoTokenizer, CLIPTextModelWithProjection } = await library()
  return Promise.all([AutoTokenizer.from_pretrained(MODEL, PINNED), CLIPTextModelWithProjection.from_pretrained(MODEL, { ...PINNED, dtype: "q8" })])
})
const vision = once(async () => {
  const { AutoProcessor, CLIPVisionModelWithProjection, RawImage } = await library()
  const [processor, model] = await Promise.all([AutoProcessor.from_pretrained(MODEL, PINNED), CLIPVisionModelWithProjection.from_pretrained(MODEL, { ...PINNED, dtype: "q8" })])
  return [processor, model, RawImage]
})

let queue = Promise.resolve()
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      let output
      if (data.image) {
        const [processor, model, RawImage] = await vision()
        output = (await model(await processor(await RawImage.fromBlob(data.image)))).image_embeds
      } else {
        const [tokenizer, model] = await text()
        output = (await model(tokenizer([data.text], { padding: true, truncation: true }))).text_embeds
      }
      self.postMessage({ id: data.id, vector: Float32Array.from(output.data) })
    } catch (error) {
      self.postMessage({ id: data.id, error: error?.message || String(error) })
    }
  })
}
