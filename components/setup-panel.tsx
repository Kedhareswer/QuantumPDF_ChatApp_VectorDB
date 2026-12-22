"use client"

import { confirmAction } from "@/components/confirm-dialog"
import { Diagnostics } from "@/components/diagnostics"
import { EmbeddingSettings } from "@/components/embedding-settings"
import { PipelineSettings } from "@/components/pipeline-settings"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AI_PROVIDERS, PROVIDER_GROUPS, type ProviderId } from "@/lib/ai-providers"
import type { RAGEngine } from "@/lib/rag-engine"
import { useAppStore } from "@/lib/store"
import type { VectorDBConfig } from "@/lib/vector-database-types"
import { ChevronDown, ExternalLink, Eye, EyeOff } from "lucide-react"
import { useId, useState, type ReactNode } from "react"

export type TestResult = { ok: true } | { ok: false; error: string }

const STORES = {
  local: { name: "This browser", note: "Free, private and nothing to set up. Documents stay on this device." },
  pinecone: {
    name: "Pinecone",
    note: "A hosted index. It is created with the first document, sized to your embedding model.",
    signupUrl: "https://www.pinecone.io/",
  },
  weaviate: {
    name: "Weaviate",
    note: "Weaviate Cloud or your own server. A key is only needed where sign-in is on.",
    signupUrl: "https://console.weaviate.cloud/",
  },
} as const
type StoreId = keyof typeof STORES

function OutsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4 hover:no-underline">
      {children}
      <ExternalLink aria-hidden="true" className="h-3 w-3" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  )
}

function KeyField({ id, label, value, placeholder, link, onChange }: { id: string; label: string; value: string; placeholder: string; link?: ReactNode; onChange: (value: string) => void }) {
  const [shown, setShown] = useState(false)
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {link}
      </div>
      <div className="relative">
        <Input
          id={id}
          type={shown ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value.trim())}
          placeholder={placeholder}
          className="pr-11"
        />
        <button
          type="button"
          aria-label={shown ? "Hide key" : "Show key"}
          onClick={() => setShown(!shown)}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center focus-visible:-outline-offset-4"
        >
          {shown ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
        </button>
      </div>
    </div>
  )
}

/** Always two lines tall, so connecting never moves the fields below it. */
function ConnectionStatus({ onRetry }: { onRetry: () => void }) {
  const { aiConfig, modelStatus, modelError } = useAppStore()
  const failed = modelStatus === "error"
  const text = {
    config: "Not connected. Paste a key and it connects by itself.",
    loading: "Connecting",
    ready: `Connected. ${aiConfig.model} will answer your questions.`,
    error: `Could not connect. ${modelError}`,
  }[modelStatus]
  return (
    <div className={`flex min-h-14 items-center gap-3 border-2 px-3 py-2 ${failed ? "border-destructive" : "border-black"}`}>
      <span aria-hidden="true" className={`h-3 w-3 shrink-0 border-2 ${failed ? "border-destructive bg-destructive" : `border-black ${modelStatus === "ready" ? "bg-black" : "bg-white"}`}`} />
      <p role="status" className="min-w-0 flex-1 text-xs [overflow-wrap:anywhere]">{text}</p>
      {failed && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

function ProviderSettings({ onRetry }: { onRetry: () => void }) {
  const { aiConfig, setAIConfig } = useAppStore()
  const maxTokensId = useId()
  // Kept in memory, so switching providers and back never loses a typed key.
  const [keys, setKeys] = useState<Partial<Record<string, string>>>({})
  const provider = AI_PROVIDERS[aiConfig.provider as ProviderId]
  const viaServer = aiConfig.provider === "huggingface"
  const listed: string[] = provider?.models ?? []
  // A saved model that is not on the list stays visible, or the field would look empty.
  const models = !aiConfig.model || listed.includes(aiConfig.model) ? listed : [aiConfig.model, ...listed]

  const changeProvider = (id: string) => {
    const next = AI_PROVIDERS[id as ProviderId]
    setKeys({ ...keys, [aiConfig.provider]: aiConfig.apiKey })
    setAIConfig({ ...aiConfig, provider: id as ProviderId, model: next.defaultModel, baseUrl: next.defaultBaseUrl, apiKey: keys[id] ?? "" })
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <label htmlFor="provider" className="block text-sm font-medium">Provider</label>
        <Select value={aiConfig.provider} onValueChange={changeProvider}>
          <SelectTrigger id="provider"><SelectValue /></SelectTrigger>
          <SelectContent>
            {PROVIDER_GROUPS.map(([group, ids]) => (
              <SelectGroup key={group}>
                <SelectLabel>{group}</SelectLabel>
                {ids.map((id) => <SelectItem key={id} value={id}>{AI_PROVIDERS[id].name}</SelectItem>)}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <KeyField
          id="provider-key"
          label="API key"
          value={aiConfig.apiKey}
          placeholder={`Paste your ${provider?.name ?? ""} key`}
          link={provider && <OutsideLink href={provider.signupUrl}>Get a key</OutsideLink>}
          onChange={(apiKey) => setAIConfig({ ...aiConfig, apiKey })}
        />
        <p className="text-xs text-gray-600">
          {viaServer
            ? "Sent to Hugging Face through this site’s server and never saved. Leave it blank if the server has its own key."
            : `Goes straight from your browser to ${provider?.name ?? "the provider"} and is never saved. You paste it again after a reload.`}
        </p>
      </div>

      <div className="space-y-2">
        <label htmlFor="model" className="block text-sm font-medium">Model</label>
        <Select value={aiConfig.model} onValueChange={(model) => setAIConfig({ ...aiConfig, model })}>
          <SelectTrigger id="model"><SelectValue /></SelectTrigger>
          <SelectContent>
            {models.map((model) => (
              <SelectItem key={model} value={model}>
                {aiConfig.provider === "groq" && model === "minimaxai/minimax-m2.7" ? `${model} (Enterprise only)` : model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <ConnectionStatus onRetry={onRetry} />

      <details className="group border-t-2 border-black pt-4">
        <summary className="flex min-h-9 list-none items-center justify-between text-sm font-semibold [&::-webkit-details-marker]:hidden">
          More options
          <ChevronDown aria-hidden="true" className="motion-move h-4 w-4 transition-transform duration-150 ease-out group-open:rotate-180" />
        </summary>
        <div className="space-y-6 pt-4">
          <EmbeddingSettings />
          <div className="space-y-3">
            <div className="flex justify-between text-sm font-medium">
              <span id="temperature-label">Temperature</span>
              <span className="font-mono tabular-nums">{(aiConfig.temperature ?? 0.1).toFixed(1)}</span>
            </div>
            <Slider aria-label="Temperature" value={[aiConfig.temperature ?? 0.1]} onValueChange={([temperature]) => setAIConfig({ ...aiConfig, temperature })} min={0} max={2} step={0.1} />
            <p className="text-xs text-gray-600">
              {aiConfig.provider === "anthropic" ? "Claude models no longer accept a temperature, so this has no effect here." : "Low values stay close to your documents. Reasoning models ignore it."}
            </p>
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={maxTokensId} className="text-sm font-medium">
                Longest answer: {aiConfig.maxTokens ? `${aiConfig.maxTokens.toLocaleString()} tokens` : "automatic"}
              </label>
              <Switch id={maxTokensId} aria-label="Automatic answer length" checked={aiConfig.maxTokens === undefined} onCheckedChange={(auto) => setAIConfig({ ...aiConfig, maxTokens: auto ? undefined : 4000 })} />
            </div>
            {aiConfig.maxTokens !== undefined && (
              <>
                <Slider aria-label="Longest answer in tokens" value={[aiConfig.maxTokens]} onValueChange={([maxTokens]) => setAIConfig({ ...aiConfig, maxTokens })} min={500} max={16000} step={500} />
                <p className="text-xs text-gray-600">Reasoning models spend part of this on thinking. Low limits can cut an answer off.</p>
              </>
            )}
          </div>
        </div>
      </details>
    </div>
  )
}

function StorageSettings({ onTest }: { onTest: (config: VectorDBConfig) => Promise<TestResult> }) {
  const { vectorDBConfig, setVectorDBConfig, addError } = useAppStore()
  const [drafts, setDrafts] = useState<Partial<Record<string, { apiKey: string; url: string }>>>({})
  const [dimension, setDimension] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const id = vectorDBConfig.provider as StoreId
  const store = STORES[id]
  const set = (partial: Partial<VectorDBConfig>) => setVectorDBConfig({ ...vectorDBConfig, ...partial })

  const change = (next: string) => {
    setDrafts({ ...drafts, [id]: { apiKey: vectorDBConfig.apiKey ?? "", url: vectorDBConfig.url ?? "" } })
    set({
      provider: next as StoreId,
      apiKey: drafts[next]?.apiKey ?? "",
      url: drafts[next]?.url ?? "",
      indexName: vectorDBConfig.indexName || "pdf-documents",
      collection: vectorDBConfig.collection || "documents",
    })
  }
  const test = async () => {
    setTesting(true)
    const result = await onTest(vectorDBConfig)
    setTesting(false)
    addError(result.ok ? { type: "success", title: `${store.name} is connected`, message: "New documents are stored there too." } : { type: "error", title: `Could not reach ${store.name}`, message: result.error })
  }
  const incomplete = id === "pinecone" ? !vectorDBConfig.apiKey : id === "weaviate" && !vectorDBConfig.url
  const commitDimension = () => {
    const parsed = Number(dimension)
    if (Number.isInteger(parsed) && parsed > 0) set({ dimension: parsed })
    setDimension(null)
  }

  return (
    <section aria-labelledby="storage-heading" className="space-y-4">
      <h3 id="storage-heading" className="label-mono">Search index</h3>
      <div className="space-y-2">
        <label htmlFor="vector-store" className="block text-sm font-medium">Where passages are stored</label>
        <Select value={id} onValueChange={change}>
          <SelectTrigger id="vector-store"><SelectValue /></SelectTrigger>
          <SelectContent>
            {Object.entries(STORES).map(([key, { name }]) => <SelectItem key={key} value={key}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="text-xs text-gray-600">{store.note}</p>
      </div>
      {id !== "local" && (
        <>
          <KeyField
            id="vector-key"
            label={id === "weaviate" ? "API key (optional)" : "API key"}
            value={vectorDBConfig.apiKey ?? ""}
            placeholder={`${store.name} key`}
            link={"signupUrl" in store && <OutsideLink href={store.signupUrl}>Open {store.name}</OutsideLink>}
            onChange={(apiKey) => set({ apiKey })}
          />
          {id === "weaviate" && (
            <div className="space-y-2">
              <label htmlFor="vector-url" className="block text-sm font-medium">Address</label>
              <Input id="vector-url" type="url" value={vectorDBConfig.url ?? ""} onChange={(event) => set({ url: event.target.value.trim() })} placeholder="https://name.weaviate.cloud" />
            </div>
          )}
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <div className="space-y-2">
              <label htmlFor="vector-index" className="block text-sm font-medium">Index name</label>
              <Input
                id="vector-index"
                value={(id === "weaviate" ? vectorDBConfig.collection : vectorDBConfig.indexName) ?? ""}
                onChange={(event) => set({ indexName: event.target.value, collection: event.target.value })}
                placeholder="pdf-documents"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="vector-dimension" className="block text-sm font-medium">Dimension</label>
              <Input id="vector-dimension" type="number" min={1} value={dimension ?? String(vectorDBConfig.dimension ?? 1536)} onChange={(event) => setDimension(event.target.value)} onBlur={commitDimension} />
            </div>
          </div>
          <Button variant="outline" className="w-full" onClick={() => void test()} disabled={testing || incomplete}>
            {testing ? "Testing" : "Test connection"}
          </Button>
          {/* Two lines in both states, so the sections below stay put. */}
          <p role="status" className="min-h-8 text-xs text-gray-600">
            {incomplete
              ? `Until ${id === "pinecone" ? "a key" : "an address"} is given, passages are kept and searched in this browser only.`
              : "New documents are stored here and in this browser."}
          </p>
        </>
      )}
    </section>
  )
}

function SavedData({ onClear }: { onClear: () => Promise<void> }) {
  const { rememberSession, setRememberSession } = useAppStore()
  const clear = async () => {
    if (await confirmAction({ title: "Delete everything saved here?", message: "All documents, pictures and chat history are removed from this browser. This cannot be undone.", action: "Delete everything" })) await onClear()
  }
  const toggle = async (on: boolean) => {
    if (on || (await confirmAction({ title: "Stop saving in this browser?", message: "What was saved so far is deleted. Your documents and chat stay open until you close or reload the page.", action: "Stop saving" }))) setRememberSession(on)
  }
  return (
    <section aria-labelledby="saved-heading" className="space-y-4">
      <h3 id="saved-heading" className="label-mono">Saved on this device</h3>
      <div className="flex items-start justify-between gap-4">
        <label htmlFor="remember-session" className="cursor-pointer text-sm font-medium">Remember documents and chat</label>
        <Switch id="remember-session" checked={rememberSession} onCheckedChange={(on) => void toggle(on)} />
      </div>
      <p className="text-xs text-gray-600">Saved without encryption, so anyone who uses this browser profile can read it. Turn it off on shared computers. API keys are never saved.</p>
      <Button variant="outline" className="w-full border-destructive text-destructive hover:border-destructive hover:bg-destructive" onClick={() => void clear()}>
        Delete saved data
      </Button>
    </section>
  )
}

interface SetupPanelProps {
  onRetry: () => void
  onTestStore: (config: VectorDBConfig) => Promise<TestResult>
  onClearSavedData: () => Promise<void>
  engine: Pick<RAGEngine, "runDiagnostics">
}

const SUB_TAB = "h-10 flex-none px-0 not-first:border-l-0 border-b-4 border-transparent hover:bg-transparent hover:border-gray-300 data-[state=active]:border-black data-[state=active]:bg-transparent data-[state=active]:text-black"

export function SetupPanel({ onRetry, onTestStore, onClearSavedData, engine }: SetupPanelProps) {
  return (
    <Tabs defaultValue="provider">
      <TabsList aria-label="Setup sections" className="mb-6 gap-6 border-0 border-b-2">
        <TabsTrigger value="provider" className={SUB_TAB}>Provider</TabsTrigger>
        <TabsTrigger value="pipeline" className={SUB_TAB}>Pipeline</TabsTrigger>
        <TabsTrigger value="data" className={SUB_TAB}>Data</TabsTrigger>
      </TabsList>
      <TabsContent value="provider"><ProviderSettings onRetry={onRetry} /></TabsContent>
      <TabsContent value="pipeline"><PipelineSettings /></TabsContent>
      <TabsContent value="data">
        <div className="space-y-8">
          <StorageSettings onTest={onTestStore} />
          <SavedData onClear={onClearSavedData} />
          <Diagnostics engine={engine} />
        </div>
      </TabsContent>
    </Tabs>
  )
}
