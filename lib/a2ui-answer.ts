/**
 * The interactive part of an answer, written by the model as A2UI v1.0
 * messages (https://a2ui.org) inside one fenced block of the answer text:
 *
 *   ```a2ui
 *   {"version":"1.0","createSurface":{...}}
 *   {"version":"1.0","updateComponents":{...}}
 *   ```
 *
 * This file only finds, limits and describes that block. Drawing it is
 * components/answer-surface.tsx, which loads the A2UI renderer on demand.
 */

/** Names the set of components an answer may use (components/a2ui-catalog.tsx). */
export const A2UI_CATALOG_ID = "https://quantum-pdf.vercel.app/a2ui/answer-catalog-v1.json"

/** A model's output is untrusted: an interface larger than this is not drawn. */
export const A2UI_LIMITS = { characters: 40_000, messages: 24, components: 120 } as const

const OPENING = "```a2ui"
const BLOCK = /(^|\n)```a2ui[^\n]*\n([\s\S]*?)(\n```[^\n]*|$)/

export interface SplitAnswer {
  /** The written answer, without the interface block. */
  text: string
  /** The block's content, or null when the answer has none. */
  ui: string | null
  /** The block is still being written. */
  open: boolean
}

/** Separate the written answer from its interface block. */
export function splitAnswer(content: string): SplitAnswer {
  const match = BLOCK.exec(content)
  if (!match) {
    // An opening fence that is still being typed would flash as stray backticks.
    const tail = /\n`{1,3}[a-z0-9]{0,4}$/.exec(content)
    const opens = tail && (content.slice(0, tail.index).match(/```/g) ?? []).length % 2 === 0
    const typing = opens && OPENING.startsWith(tail[0].slice(1))
    return { text: typing ? content.slice(0, tail.index) : content, ui: null, open: false }
  }
  const text = (content.slice(0, match.index) + content.slice(match.index + match[0].length)).trim()
  return { text, ui: match[2], open: match[3] === "" }
}

export type A2uiMessage = Record<string, unknown>

const KINDS = ["createSurface", "updateComponents", "updateDataModel"] as const

function parseLines(source: string): unknown[] | null {
  try {
    return source.split("\n").map((line) => line.trim()).filter(Boolean).flatMap((line) => JSON.parse(line) as unknown)
  } catch {
    try {
      const whole: unknown = JSON.parse(source)
      return Array.isArray(whole) ? whole : [whole]
    } catch {
      return null
    }
  }
}

/**
 * The block as A2UI messages, or null when it is not valid JSON or is too
 * large. Only the three messages that build a surface are kept, and each is
 * pointed at this app's catalog whatever the model named.
 */
export function parseA2ui(source: string): A2uiMessage[] | null {
  if (source.length > A2UI_LIMITS.characters) return null
  const parsed = parseLines(source)
  if (!parsed || parsed.length === 0 || parsed.length > A2UI_LIMITS.messages) return null

  const messages: A2uiMessage[] = []
  let components = 0
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null
    const message = item as Record<string, unknown>
    const kind = KINDS.find((key) => message[key] && typeof message[key] === "object")
    if (!kind) continue
    const body = { ...(message[kind] as Record<string, unknown>) }
    if (kind === "createSurface") body.catalogId = A2UI_CATALOG_ID
    if (Array.isArray(body.components)) components += body.components.length
    messages.push({ version: "1.0", [kind]: body })
  }
  if (components > A2UI_LIMITS.components) return null
  return messages.some((message) => "createSurface" in message) ? messages : null
}

/** Shown in the prompt, and checked against the real renderer in the tests. */
export const A2UI_EXAMPLE = [
  `{"version":"1.0","createSurface":{"surfaceId":"answer","catalogId":"${A2UI_CATALOG_ID}"}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"answer","components":[{"id":"root","component":"Column","children":["figures","pick","go","more"]},{"id":"figures","component":"Row","children":["f1","f2"]},{"id":"f1","component":"Stat","label":"Warranty","value":"24 months","note":"[handbook.pdf, p.2]"},{"id":"f2","component":"Stat","label":"Returns","value":"30 days","note":"[handbook.pdf, p.3]"},{"id":"pick","component":"ChoicePicker","label":"Which product do you mean?","options":[{"label":"Model A","value":"Model A"},{"label":"Model B","value":"Model B"}],"value":{"@path":"/product"}},{"id":"go","component":"Button","child":"goText","variant":"primary","action":{"event":{"name":"ask","userMessage":{"@call":"formatString","args":{"value":"What does the warranty cover for \${/product}?"}}}}},{"id":"goText","component":"Text","text":"Ask about this product"},{"id":"more","component":"Button","child":"moreText","action":{"event":{"name":"ask","userMessage":"How do I claim the warranty?"}}},{"id":"moreText","component":"Text","text":"How do I claim the warranty?"}]}}`,
  `{"version":"1.0","updateDataModel":{"surfaceId":"answer","path":"/","value":{"product":["Model A"]}}}`,
].join("\n")

/** Added to the answer prompt when interactive answers are on. */
export const A2UI_PROMPT = `Interactive part (optional, A2UI v1.0):
After the written answer you may add ONE fenced block that starts with \`\`\`a2ui and describes an interface for the reader. Add it only when it helps them act:
- the question fits more than one document, product or meaning: let them choose
- two to four key figures are worth seeing at a glance
- things are compared side by side: one tab or card each
- two or three follow-up questions that these sources can answer
Otherwise leave it out. The written answer must be complete without the block, and every fact in the block needs its citation, exactly as in the text.

Inside the block write one JSON object per line: createSurface, then updateComponents, then updateDataModel if a component reads data. Components are a flat list; they refer to each other by id, and one has the id "root".
- Text: text (Markdown and citations allowed), variant "body" or "caption"
- Column, Row, List: children (a list of ids)
- Card: child (one id). Divider: no properties
- Tabs: tabs (a list of {"title", "child"})
- Stat: label, value, note. One key figure; put its citation in note
- Button: child (id of a Text), variant "primary", "default" or "borderless", action
- ChoicePicker: label, options (a list of {"label", "value"}), value {"@path": "/name"}, variant "mutuallyExclusive" or "multipleSelection"
- TextField: label, value {"@path": "/name"}
Use no other component. No images, icons or links.
A Button's action is {"event": {"name": "ask", "userMessage": "the next question, worded as the reader would ask it"}}. It is sent as the reader's next question. To put a choice or typed text into it, use {"@call": "formatString", "args": {"value": "... \${/name} ..."}} as the userMessage.

Example:
\`\`\`a2ui
${A2UI_EXAMPLE}
\`\`\``

/** The components of the answer catalog, and which of their properties name other components. */
const CHILD_PROPERTIES: Record<string, (component: Record<string, unknown>) => unknown[]> = {
  Text: () => [],
  Divider: () => [],
  Stat: () => [],
  ChoicePicker: () => [],
  TextField: () => [],
  Column: (c) => (Array.isArray(c.children) ? c.children : [null]),
  Row: (c) => (Array.isArray(c.children) ? c.children : [null]),
  List: (c) => (Array.isArray(c.children) ? c.children : [null]),
  Card: (c) => [c.child],
  Button: (c) => [c.child],
  Tabs: (c) => (Array.isArray(c.tabs) ? c.tabs.map((tab) => (tab as { child?: unknown } | null)?.child) : [null]),
}

export const A2UI_COMPONENTS = Object.keys(CHILD_PROPERTIES)

/**
 * Why these messages may not be drawn, or null when they may. The renderer
 * checks each component's properties; this checks what it leaves open: only
 * catalog components, one tree under "root", no loops and no missing parts.
 */
export function a2uiProblem(messages: A2uiMessage[]): string | null {
  const byId = new Map<string, Record<string, unknown>>()
  for (const message of messages) {
    const list = (message.updateComponents as { components?: unknown } | undefined)?.components
    if (!message.updateComponents) continue
    if (!Array.isArray(list)) return "updateComponents has no list of components"
    for (const item of list) {
      const component = item as Record<string, unknown> | null
      if (!component || typeof component.id !== "string" || typeof component.component !== "string") return "a component has no id or type"
      if (!(component.component in CHILD_PROPERTIES)) return `the component ${component.component} is not allowed`
      byId.set(component.id, component)
    }
  }
  if (!byId.has("root")) return "no component has the id root"

  const state = new Map<string, "open" | "done">()
  const walk = (id: unknown): string | null => {
    if (typeof id !== "string") return "a child is not named by its id"
    const component = byId.get(id)
    if (!component) return `the component ${id} is missing`
    if (state.get(id) === "open") return `the component ${id} contains itself`
    if (state.get(id) === "done") return null
    state.set(id, "open")
    for (const child of CHILD_PROPERTIES[component.component as string](component)) {
      const problem = walk(child)
      if (problem) return problem
    }
    state.set(id, "done")
    return null
  }
  return walk("root")
}
