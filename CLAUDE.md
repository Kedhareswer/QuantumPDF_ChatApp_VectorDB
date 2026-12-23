# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development
npm run dev          # Start dev server on localhost:3000 (Turbopack)

# Production
npm run build        # Build for production
npm start            # Start production server

# Linting (ESLint 9 flat config — eslint.config.mjs; there is no .eslintrc)
npm run lint         # Run Next.js ESLint

# Testing (Vitest + jsdom)
npm test             # Run tests once (no watch)
npx vitest           # Watch mode
npx vitest run <file> # Run a single test file
npm run test:e2e     # Playwright: production build + real browser, provider stubbed (e2e/)

# PWA
npm run pwa:icons    # Regenerate every PWA icon from public/brain.png (needs sharp)
npm run pwa:test     # Build + start for PWA testing
```

Unit tests live in `__tests__/` with setup at `__tests__/setup.ts`; Playwright specs live in `e2e/` (config: `playwright.config.ts`, which uses `/opt/pw-browsers/chromium` when present). The path alias `@/*` resolves to the repo root.

## Architecture Overview

QuantumPDF is a full-stack Next.js 16 + React 19 document analysis platform. All core business logic lives in **`/lib/`**. UI is in **`/components/`**, with shared primitives in `components/ui/`. The whole pipeline is drawn in `README.md`. API routes are in **`/app/api/`**.

**Keep it that way.** An August 2026 sweep deleted 50 unreferenced files (~9,700 lines) and 31 unused dependencies. Before adding a `lib/` module or a `components/ui/` primitive, check that something actually imports it — the accumulation was entirely files that were written, never wired up, and then described in the docs as if they were live. A quick reachability check from `app/**` beats trusting the docs.

### Request Flow

1. User uploads document → `hooks/use-document-queue.ts` dispatches on file type: PDFs to `lib/pdf-document-processor.ts` (server-side liteparse route), everything else to `lib/document-processor.ts` (in-browser anydoc wasm). See the document pipeline below.
2. Document text is chunked by `lib/advanced-chunking.ts` (semantic-aware, adaptive chunk sizing with overlap)
3. Chunks are embedded via `lib/ai-client.ts` (with 30-min TTL embedding cache) and stored in the vector DB via `lib/vector-database-client.ts`
   - Providers with an embeddings API (`PROVIDER_SPECS[...].embeddings`) are called in batches; a failure **throws**. Providers without one (Anthropic, Groq, DeepSeek, xAI, …) always use `generateLexicalEmbedding` (feature-hashed keywords). Never mix the two: vectors from different spaces make cosine scores meaningless. `AIClient.embeddingSpaceId` identifies the space, and `RAGEngine.initialize` re-embeds loaded documents when it changes.
   - Retrieval runs in the browser over `RAGEngine.documents`. When Pinecone/Weaviate is configured, `app/page.tsx` attaches it via `ragEngine.setVectorSearch(...)`: its nearest-neighbour hits are *added* to the candidate set and get their own vote in rank fusion. The full in-browser scan always runs too, so a remote index that is missing documents can only add recall, never hide chunks. For the `local` provider, `VectorDatabaseClient` makes no server calls at all.
   - Documents (chunks + Float32 embeddings + `embeddingSpace`) and chat history persist in IndexedDB via `lib/session-persistence.ts` and are restored on load. The AI API key is deliberately *not* persisted.
   - PDF chunks carry page numbers: `liteparse-client.ts` joins per-page text (`joinPages`) and `buildChunks(..., pageStarts)` returns `chunkPages` and `chunkPageEnds` (short pages merge into one chunk, so a chunk can span pages), aligned index-for-index with `chunks`. They travel on the document so citations say `[file, p.N]` or `[file, p.N–M]`.
   - Non-PDF chunks carry `chunkSections` (nearest Markdown heading; anydoc emits one `## <Sheet Name>` per spreadsheet sheet), so citations say `[file, Section]`.
4. User query → `lib/guardrails.ts` input validation → `lib/query-processor.ts` (HyDE, step-back prompting, query caching)
5. `lib/rag-engine.ts` orchestrates the answer: hybrid retrieval + streamed draft → LLM fact-check (`verifyAnswer`: per-claim supported/unsupported verdicts as JSON) → revision, only when the check says `revise`, followed by a re-check of the revised answer
6. `groundednessScore` / `hallucinationDetected` come from the verifier's claim verdicts on the *final* answer; the lexical `checkGroundedness` heuristic is only the fallback when the verifier's JSON doesn't parse (or in fast mode).
7. `lib/guardrails.ts` `validateOutput` is **enforced**: the displayed answer is its `sanitizedOutput` (control characters stripped; emails/phones/SSNs/Luhn-valid card numbers that appear in no retrieved source are redacted), and its remaining findings ride along as `warnings` shown under the answer.
8. **Fast answers** (store `fastMode`, "Fast" in the question box's style menu) skip follow-up resolution, query rewriting/HyDE/step-back and the fact check: one LLM call per question. Retrieval keeps only chunks within `RAGEngine.RELATIVE_FLOOR` (50%) of the best match.

### Key Modules

| Module | Role |
|--------|------|
| `lib/ai-client.ts` | Provider requests: chat, streaming, embeddings, pictures (14 providers offered in the UI, listed in `lib/ai-providers.ts`) |
| `lib/rag-engine.ts` | Answer pipeline with quality metrics (accuracy, completeness, clarity, confidence) |
| `lib/query-processor.ts` | HyDE + step-back prompting, query type classification, per-document-hash cache |
| `lib/advanced-chunking.ts` | Semantic-aware chunking with metadata (keywords, importance, word count) |
| `lib/vector-database-client.ts` | Browser client for `/api/vector-db` (Pinecone, Weaviate); no-op for `local` |
| `lib/session-persistence.ts` | IndexedDB persistence of documents + chat history across reloads |
| `lib/pipeline-settings.ts` | Every pipeline switch: default, limits and how many AI calls it can cost |
| `lib/image-library.ts` | Pictures from documents: storage, descriptions and matching by look |
| `lib/a2ui-answer.ts` | The A2UI block of an answer: prompt section, splitting it from the text, size and structure checks |
| `lib/guardrails.ts` | PII detection, injection prevention, rate limiting, output groundedness checks |
| `lib/store.ts` | Zustand store (persistent) — messages, documents, AI config, vector DB config, UI state |

### Multimodal Document Processing

Two Rust engines split the work, both bundled into the deploy (no external service, no API key) — but they run in different places:

| Input | Engine | Where it runs | Wrapper |
|---|---|---|---|
| PDF | `@llamaindex/liteparse` (PDFium, native addon) — text, OCR, page previews | server, `POST /api/pdf/extract` | `lib/liteparse-client.ts` |
| DOC/DOCX/DOCM, ODT, RTF, EPUB, PPT/PPTX/PPS, ODP, XLS/XLSX/XLSM/XLSB, ODS, CSV, TSV | `@firecrawl/anydoc-wasm` (MIT) → GitHub-Flavored Markdown | **browser (WebAssembly)** | `lib/anydoc-client.ts` |

PDFs stay on liteparse because **anydoc has no OCR and no page previews** — it errors on scanned/image-only PDFs by design. OCR is controlled by liteparse's `ocrEnabled` option; if liteparse fails or returns no text, the wrapper falls back to `unpdf` text extraction.

anydoc notes:
- **Runs entirely in the tab.** There is no `/api/document/extract` route any more, and no native anydoc addon: document bytes never leave the machine, and there is no per-platform binary to keep alive. `lib/anydoc-client.ts` is a `"use client"` module.
- The wasm module is ~6MB and is **prefetched on page load**: `app/page.tsx` calls `prefetchAnydoc()` from a `requestIdleCallback` so the download starts in the background without competing with the app's own startup chunks, and the first upload doesn't wait on it. `loadAnydoc()` memoizes the `import()` + `init()`, so an extraction that starts mid-prefetch awaits the same promise rather than fetching twice; a failed init clears the cache so the next upload retries (prefetch failures are swallowed, and surface at the real extraction instead). Turbopack emits the binary to `.next/static/media/*.wasm` via wasm-bindgen's `new URL(..., import.meta.url)` pattern.
- Conversion runs in a **Web Worker** (`lib/anydoc.worker.ts`, shared code in `lib/anydoc-convert.ts`): `toMarkdownBytes` is synchronous and used to block the main thread on large sheets. `anydoc-client.ts` falls back to the main thread when `Worker` is unavailable or the worker crashes; real conversion errors (with `code`) are rethrown, not retried.
- No `Buffer` in this module — it is browser code. Use `TextEncoder`/`TextDecoder`.
- TSV has no byte signature and no anydoc format, so `anydoc-client.ts` re-emits it as CSV via a papaparse round-trip (preserves fields containing commas).
- Format detection is `formatFromBytes` first, `formatFromExtension` as fallback — legacy `.xls` carries no signature anydoc sniffs and only resolves via the extension. Both return `undefined` (not `null`) when nothing matches.
- Extraction failures **throw**; the thrown `Error` carries a `code` (`unsupported`, `malformed`, `encrypted`, `resourceLimit`, `missingPart`). Do not reintroduce the old "processing failed" fallback report, which silently indexed the error text as if it were the document.
- `MAX_MARKDOWN_CHARS` (1M) caps a pathological document; the truncation is surfaced as a warning.
- `SUPPORTED_EXTENSIONS` is the single source of truth for the accepted non-PDF list — `lib/supported-formats.ts` builds on it rather than duplicating it.

The client orchestrator `lib/pdf-document-processor.ts` POSTs the uploaded file to that route, then runs the retained **client-side** PDF.js extractors for embedded content:
- `image-extractor.ts` — extracts embedded images
- `table-extractor.ts` — structured table extraction
- `equation-extractor.ts` — math equations via KaTeX

PDF.js runs its **legacy** build (`pdfjs-dist/legacy/build/pdf.mjs`; the modern build needs very recent JS such as `Map.prototype.getOrInsertComputed`). Its worker is served same-origin from `public/pdf.worker.min.mjs`, copied from `node_modules` by `scripts/copy-pdf-worker.mjs` (`predev`/`prebuild`) — not from a CDN, and not bundled: Turbopack's worker bootstrap uses `importScripts()`, which cannot run in PDF.js's module worker, and every `getDocument()` hung. The multimodal pass has a 30s timeout so it can never stall an upload.

`pdfjs-dist` is no longer the primary text engine — it now backs only these client-side extractors (loaded via `lib/pdf-client.js`) and the server-side fallback in `liteparse-client.ts`. (The unused URL-ingestion module `enhanced-url-processor.ts` and the `/api/search/unified` route were removed in October 2026.)

### API Routes

- `POST /api/pdf/extract` — server-side PDF text/OCR/preview extraction via liteparse (Node.js runtime)
- `GET|POST /api/vector-db` — vector DB CRUD operations
- `POST /api/huggingface/text`, `POST /api/huggingface/embedding` — proxies to Hugging Face Inference Providers. They use the caller's key; the server's `HUGGINGFACE_API_KEY` is only used for same-origin requests and is rate-limited per IP (`lib/server-key-guard.ts`). Set `HUGGINGFACE_SERVER_KEY=disabled` to never share it.
- `GET /api/ping` — health check

### State Management

Zustand store in `lib/store.ts` with `persist` middleware (localStorage). All component state derives from here — avoid local component state for anything that should survive re-renders.

## Important Configuration Notes

- Type errors fail the build; CI also runs `tsc --noEmit`, ESLint, the unit tests, the vector database tests and Playwright.
- `@llamaindex/liteparse`, `onnxruntime-node`, `@huggingface/transformers`, and `sharp` are server-external packages (`serverExternalPackages` in `next.config.mjs`) and must not be imported in client components. `@firecrawl/anydoc-wasm` is the opposite — it is client-only. Both are excluded from Vite's dep scanning in `vitest.config.ts`; without that the test worker dies trying to pre-bundle the `.node` binary and the 6MB `.wasm`.
- **Native binaries / deployment:** only `@llamaindex/liteparse` still ships platform-specific native binaries via `optionalDependencies` (e.g. `@llamaindex/liteparse-linux-x64-gnu`). A production deploy must run `npm install` on the target platform (e.g. Linux) so the correct native binary is fetched — do **not** copy a Windows `node_modules` to a Linux host. `outputFileTracingIncludes` in `next.config.mjs` traces it into the `/api/pdf/extract` function; a new route using liteparse needs an entry there. anydoc needs none of this — wasm is platform-independent and ships as a static asset.
- Node.js built-ins (`fs`, `net`, `tls`, etc.) are polyfilled to `false` on the client — any server-only code must stay in API routes or be gated with `typeof window === 'undefined'`.
- Turbopack is the default bundler (Next.js 16).

## Environment Variables

None are required: visitors paste their own provider key, which is kept in memory only. Optional:

| Variable | Effect |
| --- | --- |
| `HUGGINGFACE_API_KEY` | Lets visitors use Hugging Face without a key (see `lib/server-key-guard.ts`) |
| `HUGGINGFACE_SERVER_KEY=disabled` | Never share that key |
| `BLOCK_PRIVATE_NETWORK=true` | Keeps `/api/vector-db` off private addresses; always on when hosted on Vercel |
| `NEXT_PUBLIC_DEBUG` | Debug logs in the browser |

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript 6
- **Styling:** Tailwind CSS 4, Radix UI primitives, CSS transitions (no motion library)
- **State:** Zustand with persist middleware
- **PDF/Docs:** @llamaindex/liteparse (native server-side PDF text/OCR/previews), @firecrawl/anydoc-wasm (in-browser WebAssembly, every non-PDF format → Markdown), unpdf (serverless-safe PDF text fallback), pdfjs-dist (client-side multimodal extractors), papaparse (TSV→CSV only), jszip (DOCX embedded images). `mammoth`, `xlsx` and `tesseract.js` were all removed — anydoc replaced the first two, and liteparse's `ocrEnabled` replaced the last.
- **Onboarding:** `components/start-guide.tsx`, three steps on the empty chat page that tick themselves off; no tour library. `lib/sample-document.ts` loads `public/sample.pdf`.
- **Local AI:** matching pictures by look can run CLIP in the browser. It is opt-in; `@huggingface/transformers` is loaded from a CDN inside a worker (`lib/visual-embed.ts`), never bundled. Everything else goes through the configured provider.
- **Vector DB:** @pinecone-database/pinecone; Weaviate over its REST and GraphQL API with `fetch`
- **Markdown:** react-markdown + remark-gfm + rehype-katex
- **Testing:** Vitest + @testing-library/react + jsdom, Playwright (E2E)
- **Icons:** Lucide React

## Source viewer

A citation opens `components/source-viewer.tsx`: beside the chat from 1280 px (the chat stays usable; Escape or its button closes it), over the chat below that (the app's `Modal`). Focus returns to what opened it. `lib/source-page.ts` builds what it shows from the document's passages: those on the cited page, joined without their overlap, with the cited one marked; for files without pages, two passages on each side. Original files are not kept, so it is the text read from the page, not a picture of it, and it says so. If the passage cannot be found, the page is shown without a mark and a line says so.

## Interactive answers (A2UI)

An answer is Markdown text, complete on its own. With "Interactive answers" on (the default), the answer prompt also lets the model end it with one fenced `a2ui` block of [A2UI v1.0](https://a2ui.org) messages, one JSON object per line.

- `lib/a2ui-answer.ts` separates the block from the text (`splitAnswer`), limits it (40,000 characters, 24 messages, 120 components) and checks its structure (`a2uiProblem`: catalog components only, one tree under `root`, no loops). A block that fails is left out and the text stands; no second request is made.
- `components/a2ui-catalog.tsx` is the catalog: Text, Column, Row, List, Card, Divider, Tabs, Button, ChoicePicker and TextField with the property names of the A2UI basic catalog, plus `Stat`. There is no Image, Video, AudioPlayer or `openUrl` on purpose: an answer must not load anything from another site. Add a component there, in `CHILD_PROPERTIES` and in `A2UI_PROMPT` together; a test compares the three.
- `components/a2ui-surface.tsx` holds the renderer (`@a2ui/react`, `@a2ui/web_core`) and is loaded on demand by `components/answer-surface.tsx`. The only action is an event named `ask`: its `userMessage` becomes the reader's next question.
- The block is stored with the answer, checked by the fact check, kept out of the word-overlap check, and removed from earlier answers before they are sent back as history.
- `@a2ui/react` 0.17.1 and `@a2ui/web_core` 0.18.0 are pinned. The next release (0.17.2 with 0.19.0) moved to Zod 4 but still reads Zod 3 internals to find child components, so nothing nested is drawn; `__tests__/a2ui-render.test.tsx` fails on it. The pinned pair needs Zod 3, which has an advisory (GHSA-mrhx-c7xc-m3w5, memory use on very large lists); the size limits above are applied before Zod sees anything. Move to a newer release once that test passes on it.

## Interface rules

- Look: black on white, square corners, 2px black borders, one hard shadow (`4px 4px 0 0 #000`) on the main object, Courier labels. No second accent colour; red only for errors and destructive actions.
- Nothing may move unless the user moved it. Files being read stand in the document list where the finished document will be; status text keeps its space.
- Animate only `transform` and `opacity`, under 300 ms, with a `prefers-reduced-motion` path.
- Every control has a visible or spoken name, and dialogs and the phone drawer return focus. `e2e/interface.spec.ts` checks this at 1440 and 390 px.
- Copy says what happens in plain words. No emoji, exclamation marks or untested claims.
