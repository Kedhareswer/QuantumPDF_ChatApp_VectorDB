// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import A2uiAnswer from "@/components/a2ui-surface"
import { A2UI_EXAMPLE, parseA2ui } from "@/lib/a2ui-answer"

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function draw(busy = false) {
  const onAsk = vi.fn()
  const el = document.body.appendChild(document.createElement("div"))
  await act(async () => {
    createRoot(el).render(
      createElement(A2uiAnswer, { messages: parseA2ui(A2UI_EXAMPLE)!, host: { passages: [], onCite: () => {}, busy }, onAsk }),
    )
  })
  const button = (name: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === name)!
  return { el, onAsk, button }
}

// An action is sent once its values have settled, a few ticks after the click.
const click = (target: HTMLElement) =>
  act(async () => {
    target.click()
    await new Promise((done) => setTimeout(done, 20))
  })

afterEach(() => (document.body.innerHTML = ""))

describe("an answer's A2UI part, drawn by the A2UI renderer", () => {
  it("draws the nested components of the prompt's example", async () => {
    const { el } = await draw()
    expect(el.textContent).toContain("24 months")
    expect(el.textContent).toContain("Which product do you mean?")
    expect(el.querySelectorAll("button")).toHaveLength(2)
    expect(el.querySelectorAll("input[type=radio]")).toHaveLength(2)
  })

  it("sends a button's question, with the reader's choice filled in", async () => {
    const { el, onAsk, button } = await draw()
    await click(button("How do I claim the warranty?"))
    expect(onAsk).toHaveBeenLastCalledWith("How do I claim the warranty?")

    await click(el.querySelectorAll("input[type=radio]")[1] as HTMLInputElement)
    await click(button("Ask about this product"))
    expect(onAsk).toHaveBeenLastCalledWith("What does the warranty cover for Model B?")
  })

  it("keeps its buttons off while another answer is being written", async () => {
    const { el } = await draw(true)
    expect([...el.querySelectorAll("button")].every((b) => b.disabled)).toBe(true)
  })
})
