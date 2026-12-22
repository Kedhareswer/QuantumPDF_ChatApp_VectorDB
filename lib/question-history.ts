const KEY = "quantum-pdf-query-history"
const MAX = 50

export interface PastQuestion {
  id: string
  query: string
  timestamp: string
}

export function loadQuestions(): PastQuestion[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]")
    if (!Array.isArray(saved)) return []
    return saved.filter(
      (item): item is PastQuestion =>
        !!item && typeof item === "object" && ["id", "query", "timestamp"].every((key) => typeof (item as Record<string, unknown>)[key] === "string"),
    )
  } catch {
    return []
  }
}

export function rememberQuestion(query: string): void {
  const text = query.trim()
  if (!text) return
  const others = loadQuestions().filter((item) => item.query.toLowerCase() !== text.toLowerCase())
  try {
    localStorage.setItem(KEY, JSON.stringify([{ id: String(Date.now()), query: text, timestamp: new Date().toISOString() }, ...others].slice(0, MAX)))
  } catch {
    // Storage is full or blocked: the list is a convenience.
  }
}

export function forgetQuestions(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Nothing was stored.
  }
}
