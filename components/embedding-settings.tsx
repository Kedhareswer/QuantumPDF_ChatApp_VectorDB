"use client"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { supportsEmbeddings, type AIProvider, type EmbeddingConfig } from "@/lib/ai-client"
import { useAppStore } from "@/lib/store"

const SAME = "same"

const CHOICES: Array<[AIProvider, string]> = [
  ["openai", "OpenAI"],
  ["googleai", "Google AI"],
  ["mistral", "Mistral"],
  ["openrouter", "OpenRouter"],
  ["deepinfra", "DeepInfra"],
  ["fireworks", "Fireworks"],
  ["huggingface", "Hugging Face"],
  ["aiml", "AI/ML API"],
]

/** Which model turns documents into vectors, independent of the one that answers. */
export function EmbeddingSettings() {
  const { aiConfig, setAIConfig } = useAppStore()
  const embedding = aiConfig.embedding
  const update = (next: EmbeddingConfig | undefined) => setAIConfig({ ...aiConfig, embedding: next })
  const isRemote = !!embedding && embedding.provider !== "local"
  const needsKey = isRemote && embedding.provider !== aiConfig.provider

  return (
    <div className="space-y-3 border-t pt-4">
      <Label htmlFor="embedding-provider" className="text-sm font-medium">Document search (embeddings)</Label>
      <Select
        value={embedding?.provider ?? SAME}
        onValueChange={(value) => update(value === SAME ? undefined : { provider: value as EmbeddingConfig["provider"] })}
      >
        <SelectTrigger id="embedding-provider" className="border-2 border-black">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SAME}>
            {supportsEmbeddings(aiConfig.provider) ? "Same as the answering provider" : "Automatic (keyword search in this browser)"}
          </SelectItem>
          <SelectItem value="local">Keyword search in this browser</SelectItem>
          {CHOICES.map(([id, name]) => (
            <SelectItem key={id} value={id}>{name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {needsKey && (
        <Input
          type="password"
          autoComplete="off"
          aria-label="Embedding API key"
          value={embedding.apiKey ?? ""}
          onChange={(e) => update({ ...embedding, apiKey: e.target.value })}
          placeholder={embedding.provider === "huggingface" ? "Embedding API key (optional)" : "Embedding API key"}
          className="border-2 border-black"
        />
      )}
      {isRemote && (
        <Input
          aria-label="Embedding model"
          value={embedding.model ?? ""}
          onChange={(e) => update({ ...embedding, model: e.target.value })}
          placeholder="Model (blank = recommended)"
          className="border-2 border-black"
        />
      )}
      <p className="text-xs text-gray-600">
        {embedding?.provider === "local"
          ? "Nothing is sent out to index documents. Exact words match well; synonyms do not."
          : "Changing this re-indexes the documents you already added."}
      </p>
    </div>
  )
}
