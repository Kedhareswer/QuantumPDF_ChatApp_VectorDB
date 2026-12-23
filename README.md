# QuantumPDF

Ask questions about your PDFs, Office files, books and pictures. Every answer cites the page it came from and is checked against your documents before you rely on it. You bring your own AI key; documents and chat stay in your browser.

**Live:** [quantum-pdf.vercel.app](https://quantum-pdf.vercel.app)

## How an answer is made

```mermaid
flowchart TD
    subgraph add["Adding a file"]
        file["PDF, Office file, book or picture"] --> kind{"Kind of file"}
        kind -->|"PDF up to 4 MB"| server["Read on the server<br/>text and OCR"]
        kind -->|"Bigger PDF"| browser["Read in the browser"]
        kind -->|"Word, slides, sheets, EPUB"| browser
        kind -->|"Picture"| ocr["OCR in the browser"]
        server --> passages["Passages with page numbers"]
        browser --> passages
        ocr --> passages
        file --> pictures["Pictures in the file"]
        pictures -.->|"optional: described by your model"| passages
        passages --> index[("Search index<br/>browser, Pinecone or Weaviate")]
        pictures -.->|"optional: matched by look"| visual[("Picture index")]
    end

    subgraph ask["Asking a question"]
        question["Question"] --> guard["Input guardrails<br/>and rate limit"]
        guard --> cache{"Asked before?"}
        cache -->|no| context["Follow-up resolver"]
        context --> writer["Query writer, hypothetical answer,<br/>step-back question"]
        writer --> search["Search by meaning and by exact words"]
        search --> draft["Draft, streamed live"]
        draft --> check{"Fact check"}
        check -->|"claim not supported"| revise["Rewrite"]
        revise --> check
        check -->|supported| output["Output guardrails"]
        output --> answer["Answer with citations"]
        cache -->|yes| answer
    end

    index --> search
    visual -.-> search
```

Every box in the lower half except the search and the draft is a switch in **Setup → Pipeline**. The panel shows the most AI calls one question can use as you change it. Fast style in the question box skips to a single call. If a claim is still unsupported after the rewrite, it is listed under the answer.

## What it does

- **Answers with sources.** Click a number in the answer to open the page it cites, with the passage marked, beside the chat.
- **Answers you can act on.** The model may add key figures, tabs, a choice or follow-up buttons to an answer. It writes them as [A2UI](https://a2ui.org) v1.0, an open format for interfaces written by AI, and the app draws them with the A2UI renderer in its own style. A button asks the next question for you.
- **Reads many formats.** PDF up to 100 MB; Word, PowerPoint, Excel, OpenDocument, RTF, EPUB and CSV up to 50 MB; PNG, JPEG and other pictures.
- **Reads scans.** A PDF without text is read again with OCR. Turn on "Read scanned pages too" for files that mix text and scans.
- **Answers from pictures.** Pictures in PDFs are kept with their page. Your model can describe them so charts become searchable, and can be shown the pictures while it answers. They can also be matched by how they look, with a model that runs in the browser and needs no key.
- **14 AI providers.** OpenAI, Anthropic, Google, Mistral, xAI, DeepSeek, Groq, Cerebras, Fireworks, OpenRouter, DeepInfra, Hugging Face, Perplexity and AI/ML API. Embeddings can come from a different provider.
- **Exports.** Save a chat as Markdown, PDF or JSON, or copy a link that holds the last 10 messages. Save documents one by one or all together.
- **Works as an app.** Install it from the browser menu.

## Privacy

| What | Where it goes |
| --- | --- |
| API keys | Kept in memory, never saved. Sent from the browser straight to the provider. Hugging Face requests pass through this app's server. |
| PDFs up to 4 MB | Sent to this app's server to be read, not stored. |
| Other files and bigger PDFs | Read in the browser. |
| Passages for an answer | Sent to the provider you chose. |
| Documents, pictures and chat | Saved unencrypted in your browser. Switch it off in **Setup → Data**. |
| Pinecone or Weaviate, if you choose one | Requests pass through this app's server. |

## Run it

You need Node.js 20.9 or newer and a key from any provider above.

```bash
git clone https://github.com/Kedhareswer/QuantumPDF_ChatApp_VectorDB.git
cd QuantumPDF_ChatApp_VectorDB
npm install
npm run dev
```

Open [localhost:3000](http://localhost:3000), press **Connect**, paste a key and add a file or the sample.

No environment variables are needed. These are optional:

| Variable | Effect |
| --- | --- |
| `HUGGINGFACE_API_KEY` | Lets visitors use Hugging Face without their own key. It is spent on your account. |
| `BLOCK_PRIVATE_NETWORK=true` | Stops the vector database route from reaching private addresses. Always on when hosted on Vercel. |
| `NEXT_PUBLIC_DEBUG` | Turns on debug logs in the browser. |

## Test it

```bash
npm test                          # unit tests
npx tsc --noEmit && npm run lint
npx playwright install chromium   # once
npm run build && npm run test:e2e # browser tests, with a stand-in for the AI provider
```

CI also runs the Pinecone and Weaviate code against local copies of both databases.

**Not tested with real keys:** answers from each provider, picture matching through Gemini, Voyage AI and Cohere, and hosted Pinecone and Weaviate accounts. Tests use stand-ins for all of these.

## Where things are

| Path | What it holds |
| --- | --- |
| `app/page.tsx` | The page: session, connection, asking and storing |
| `components/start-guide.tsx` | First steps and suggested questions |
| `components/setup-panel.tsx`, `pipeline-settings.tsx` | Provider, pipeline and data settings |
| `components/chat-message.tsx`, `answer-*.tsx`, `composer.tsx` | Answers, sources and the question box |
| `components/source-viewer.tsx`, `lib/source-page.ts` | The cited page beside the chat |
| `lib/a2ui-answer.ts`, `components/a2ui-*.tsx` | The interactive part of an answer (A2UI) |
| `hooks/use-document-queue.ts` | Reading and indexing added files |
| `lib/rag-engine.ts` | The pipeline in the diagram |
| `lib/pipeline-settings.ts` | Every switch, its default and its limits |
| `lib/ai-client.ts`, `lib/ai-providers.ts` | Provider requests and model lists |
| `lib/image-library.ts` | Pictures, descriptions and matching |

More detail: [how the code works](CLAUDE.md), [installing as an app](docs/PWA_GUIDE.md), [accepted security risks](docs/SECURITY-RESIDUALS.md), [contributing](CONTRIBUTING.md).

## License

[MIT](LICENSE)
