"use client"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  DEFAULT_PIPELINE_SETTINGS,
  PIPELINE_LIMITS,
  effectivePipelineSettings,
  maxAiCalls,
  type RAGPipelineSettings,
} from "@/lib/pipeline-settings"
import { useAppStore } from "@/lib/store"
import type React from "react"
import { useId, useState } from "react"

type ToggleKey = {
  [K in keyof RAGPipelineSettings]: RAGPipelineSettings[K] extends boolean ? K : never
}[keyof RAGPipelineSettings]

interface Step {
  title: string
  detail: string
  /** Missing = the step always runs. */
  toggle?: ToggleKey
  /** Uses an extra AI call. */
  ai?: boolean
  /** Extra controls, shown while the step is on. */
  controls?: React.ReactNode
}

/** Number field that commits on blur, so half-typed values never reach the pipeline. */
function NumberField({
  label,
  value,
  limits,
  step = 1,
  onCommit,
}: {
  label: string
  value: number
  limits: { min: number; max: number }
  step?: number
  onCommit: (value: number) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const parsed = Number(draft)
    if (draft !== null && draft.trim() !== "" && Number.isFinite(parsed)) {
      onCommit(Math.min(limits.max, Math.max(limits.min, parsed)))
    }
    setDraft(null)
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-xs text-gray-600">{label}</label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={limits.min}
        max={limits.max}
        step={step}
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-9 w-24 text-right font-mono text-xs"
      />
    </div>
  )
}

/** "Automatic" switch plus the number it reveals. */
function AutoNumberField({
  label,
  value,
  fallback,
  limits,
  step,
  onChange,
}: {
  label: string
  value: number | "auto"
  fallback: number
  limits: { min: number; max: number }
  step?: number
  onChange: (value: number | "auto") => void
}) {
  const id = useId()
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-xs text-gray-600">{label}: automatic</label>
        <Switch id={id} checked={value === "auto"} onCheckedChange={(auto) => onChange(auto ? "auto" : fallback)} />
      </div>
      {value !== "auto" && <NumberField label={label} value={value} limits={limits} step={step} onCommit={onChange} />}
    </div>
  )
}

/**
 * The question-answering workflow as a diagram that doubles as its settings:
 * every step is drawn in the order it runs, and switched where it stands.
 */
export function PipelineSettings() {
  const { pipeline, setPipeline, resetPipeline } = useAppStore()
  const active = effectivePipelineSettings(pipeline)
  const calls = maxAiCalls(pipeline)
  const isDefault = (Object.keys(DEFAULT_PIPELINE_SETTINGS) as Array<keyof RAGPipelineSettings>).every(
    (key) => pipeline[key] === DEFAULT_PIPELINE_SETTINGS[key],
  )

  const groups: Array<{ title: string; steps: Step[] }> = [
    {
      title: "Your question",
      steps: [
        {
          title: "Input guardrails",
          detail: "Checks length, cleans control characters and flags prompt injection.",
          toggle: "inputGuardrailsEnabled",
        },
        {
          title: "Rate limit",
          detail: "Stops a runaway session from spending your API credit.",
          toggle: "rateLimitEnabled",
          controls: (
            <NumberField
              label="Questions per minute"
              value={pipeline.rateLimitMaxPerMinute}
              limits={PIPELINE_LIMITS.rateLimitMaxPerMinute}
              onCommit={(rateLimitMaxPerMinute) => setPipeline({ rateLimitMaxPerMinute })}
            />
          ),
        },
        {
          title: "Answer cache",
          detail: "Repeats of a question reuse the last answer for 30 minutes.",
          toggle: "queryCacheEnabled",
        },
        {
          title: "Follow-up resolver",
          detail: "Turns “what does it cost?” into a complete question.",
          toggle: "contextResolutionEnabled",
          ai: true,
        },
      ],
    },
    {
      title: "Search",
      steps: [
        {
          title: "Query writer",
          detail: "Rewrites the question and tries other wordings.",
          toggle: "queryRewriteEnabled",
          ai: true,
        },
        {
          title: "Hypothetical answer",
          detail: "Drafts a likely answer and searches for text like it (HyDE).",
          toggle: "hydeEnabled",
          ai: true,
        },
        {
          title: "Step-back question",
          detail: "Also searches for the broader topic.",
          toggle: "stepBackEnabled",
          ai: true,
        },
        {
          title: "Retrieval",
          detail: "Finds and ranks matching passages by meaning and by keyword.",
          controls: (
            <>
              <AutoNumberField
                label="Passages"
                value={pipeline.topK}
                fallback={8}
                limits={PIPELINE_LIMITS.topK}
                onChange={(topK) => setPipeline({ topK })}
              />
              <AutoNumberField
                label="Document tokens"
                value={pipeline.tokenBudget}
                fallback={8000}
                limits={PIPELINE_LIMITS.tokenBudget}
                step={500}
                onChange={(tokenBudget) => setPipeline({ tokenBudget })}
              />
              <NumberField
                label="Drop below (share of best match)"
                value={pipeline.relativeFloor}
                limits={PIPELINE_LIMITS.relativeFloor}
                step={0.05}
                onCommit={(relativeFloor) => setPipeline({ relativeFloor })}
              />
            </>
          ),
        },
        {
          title: "Show pictures to the model",
          detail: "Sends up to 3 matching pictures with the question. Needs a model that can see images.",
          toggle: "visionEnabled",
        },
      ],
    },
    {
      title: "Answer",
      steps: [
        { title: "Draft", detail: "The model answers from the passages it was given.", ai: true },
        {
          title: "Live streaming",
          detail: "Shows the draft as it is written. It can still change after the fact check.",
          toggle: "streamingEnabled",
        },
        {
          title: "Interactive answers",
          detail: "Lets the model add key figures, tabs, choices and follow-up buttons to an answer, as A2UI. Adds about 1,000 tokens to each question.",
          toggle: "interactiveAnswersEnabled",
        },
        {
          title: "Fact check",
          detail: "A second call checks every claim against your documents.",
          toggle: "factCheckEnabled",
          ai: true,
          controls: (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-gray-600" id="max-revisions-label">Rewrites if it fails</span>
              <Select
                value={String(pipeline.maxRevisions)}
                onValueChange={(value) => setPipeline({ maxRevisions: Number(value) as 0 | 1 | 2 })}
              >
                <SelectTrigger aria-labelledby="max-revisions-label" className="h-9 w-24 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">None</SelectItem>
                  <SelectItem value="1">Up to 1</SelectItem>
                  <SelectItem value="2">Up to 2</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ),
        },
        {
          title: "Output guardrails",
          detail: "Hides card numbers, emails and similar values that are not in your documents.",
          toggle: "outputGuardrailsEnabled",
        },
      ],
    },
  ]

  return (
    <div className="space-y-6">
      <div className="border-2 border-black p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <label htmlFor="pipeline-fast" className="space-y-1 cursor-pointer">
            <span className="block text-sm font-semibold">Fast answers</span>
            <span className="block text-xs text-gray-600">One AI call per question. Skips rewriting and the fact check.</span>
          </label>
          <Switch
            id="pipeline-fast"
            checked={pipeline.fastMode}
            onCheckedChange={(fastMode) => setPipeline({ fastMode })}
            className="mt-0.5 shrink-0"
          />
        </div>
        <p className="border-t border-gray-300 pt-3 text-xs" aria-live="polite">
          {calls === 1 ? "1 AI call" : `Up to ${calls} AI calls`} per question with these settings.
        </p>
      </div>

      {groups.map((group) => (
        <section key={group.title} className="space-y-3">
          <h3 className="label-mono">{group.title}</h3>
          <ol className="relative">
            {group.steps.map((step, index) => {
              const on = step.toggle ? active[step.toggle] : true
              // Fast answers overrides these: show them off and locked rather than lying about it.
              const locked = !!step.toggle && pipeline.fastMode && pipeline[step.toggle] && !on
              const id = `pipeline-${step.toggle ?? step.title}`
              return (
                <li key={step.title} className="relative flex gap-3 pb-5 last:pb-0">
                  {index < group.steps.length - 1 && (
                    <span aria-hidden="true" className="absolute left-[5px] top-4 -bottom-1 w-0.5 bg-black" />
                  )}
                  <span
                    aria-hidden="true"
                    className={`relative z-10 mt-1 h-3 w-3 shrink-0 border-2 border-black ${on ? "bg-black" : "bg-white"}`}
                  />
                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <label htmlFor={step.toggle ? id : undefined} className={`min-w-0 space-y-0.5 ${step.toggle && !locked ? "cursor-pointer" : ""}`}>
                        <span className={`block text-sm font-medium ${on ? "" : "text-gray-600"}`}>
                          {step.title}
                          {step.ai && <span className="ml-2 font-mono text-xs font-normal text-gray-600">+1 call</span>}
                        </span>
                        <span className="block text-xs text-gray-600">{step.detail}</span>
                      </label>
                      {step.toggle ? (
                        <Switch
                          id={id}
                          checked={on}
                          disabled={locked || (pipeline.fastMode && !on)}
                          onCheckedChange={(checked) => setPipeline({ [step.toggle!]: checked })}
                          className="mt-0.5 shrink-0"
                        />
                      ) : (
                        <span className="mt-0.5 shrink-0 text-xs text-gray-600">Always</span>
                      )}
                    </div>
                    {step.controls && on && <div className="space-y-3 border-l-2 border-gray-300 pl-3">{step.controls}</div>}
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      ))}

      <section className="space-y-3">
        <h3 className="label-mono">New documents</h3>
        <p className="text-xs text-gray-600">Used for the next file you add. Documents already in your library keep their passages.</p>
        <NumberField
          label="Passage length (characters)"
          value={pipeline.chunkSize}
          limits={PIPELINE_LIMITS.chunkSize}
          step={100}
          onCommit={(chunkSize) => setPipeline({ chunkSize })}
        />
        <NumberField
          label="Overlap (characters)"
          value={pipeline.chunkOverlap}
          limits={{ min: 0, max: Math.floor(pipeline.chunkSize / 2) }}
          step={50}
          onCommit={(chunkOverlap) => setPipeline({ chunkOverlap })}
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-gray-600" id="ocr-language-label">Scan (OCR) language</span>
          <Select value={pipeline.ocrLanguage} onValueChange={(ocrLanguage) => setPipeline({ ocrLanguage })}>
            <SelectTrigger aria-labelledby="ocr-language-label" className="h-9 w-32 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OCR_LANGUAGES.map(([code, name]) => (
                <SelectItem key={code} value={code}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      <Button
        variant="outline"
        onClick={resetPipeline}
        disabled={isDefault}
        className="w-full"
      >
        Restore defaults
      </Button>
    </div>
  )
}

const OCR_LANGUAGES = [
  ["eng", "English"],
  ["hin", "Hindi"],
  ["tel", "Telugu"],
  ["tam", "Tamil"],
  ["deu", "German"],
  ["fra", "French"],
  ["spa", "Spanish"],
  ["por", "Portuguese"],
  ["ita", "Italian"],
  ["ara", "Arabic"],
  ["chi_sim", "Chinese"],
  ["jpn", "Japanese"],
  ["kor", "Korean"],
  ["rus", "Russian"],
] as const
