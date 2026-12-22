import { describe, expect, it } from "vitest"
import { useAppStore } from "@/lib/store"

type Merge = (saved: unknown, current: unknown) => { aiConfig: { provider: string; model: string; apiKey: string } }

const load = (aiConfig: unknown) => {
  const { merge } = (useAppStore as unknown as { persist: { getOptions(): { merge: Merge } } }).persist.getOptions()
  return merge({ aiConfig }, useAppStore.getState()).aiConfig
}

describe("saved model", () => {
  it("shows the replacement for a retired model", () => {
    expect(load({ provider: "anthropic", model: "claude-opus-5", apiKey: "" }).model).toBe("claude-opus-5-6")
  })

  it("leaves a current or unknown model alone", () => {
    expect(load({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "" }).model).toBe("claude-opus-5-5")
    expect(load({ provider: "groq", model: "my/own-model", apiKey: "" }).model).toBe("my/own-model")
  })

  it("keeps the defaults when nothing was saved", () => {
    expect(load(undefined)).toEqual(useAppStore.getState().aiConfig)
  })
})
