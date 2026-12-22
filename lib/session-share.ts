import type { Message } from "@/lib/store"

export const MAX_SHARED_PAYLOAD_CHARS = 64_000
export const MAX_SHARED_MESSAGES = 100

/**
 * Safely coerces a Date, ISO string, or epoch number into a valid Date.
 * Falls back cleanly so `.toISOString()` and `.toLocaleTimeString()` never throw.
 */
export function toValidDate(value: unknown, fallback: Date = new Date(0)): Date {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? new Date(fallback.getTime()) : value
  }
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? new Date(fallback.getTime()) : parsed
  }
  return new Date(fallback.getTime())
}

/**
 * Encodes UTF-8 text into URL-safe base64url (no `+`, `/`, or `=` padding)
 * so share links survive query-string parsing across tools and messengers.
 */
export function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/**
 * Decodes base64url (or legacy standard base64, including `+` converted to space
 * by `URLSearchParams`) back into UTF-8 text.
 */
export function decodeBase64UrlUtf8(encoded: string): string {
  const normalized = encoded.replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/")
  const paddingNeeded = (4 - (normalized.length % 4)) % 4
  const padded = normalized + "=".repeat(paddingNeeded)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

export interface SharedSessionPayload {
  id?: string
  createdAt?: string
  messages: Array<{
    id?: string
    role: string
    content: string
    timestamp?: unknown
    sources?: unknown
  }>
  documentNames?: string[]
  summary?: string
}

/**
 * Encodes a session transcript for `#session=` preview links, enforcing message
 * count and encoded payload size caps.
 */
export function encodeSharedSession(payload: SharedSessionPayload): string {
  const cappedPayload: SharedSessionPayload = {
    ...payload,
    messages: payload.messages.slice(-MAX_SHARED_MESSAGES).map((msg) => ({
      id: msg.id,
      role: msg.role,
      content: msg.content,
      timestamp: toValidDate(msg.timestamp, new Date()).toISOString(),
      ...(Array.isArray(msg.sources) ? { sources: msg.sources.map((s) => String(s)) } : {}),
    })),
  }
  const encoded = encodeBase64UrlUtf8(JSON.stringify(cappedPayload))
  if (encoded.length > MAX_SHARED_PAYLOAD_CHARS) {
    throw new Error(
      `Share link exceeds the ${Math.floor(MAX_SHARED_PAYLOAD_CHARS / 1000)} KB size limit. Export the chat instead.`,
    )
  }
  return encoded
}

/**
 * The transcript travels in the URL *fragment*: browsers never send it to the
 * server, so shared chats stay out of access logs, analytics and referrers, and
 * long ones don't hit the server's URL length limit.
 */
export function buildShareUrl(origin: string, payload: SharedSessionPayload): string {
  return `${origin}/#session=${encodeSharedSession(payload)}`
}

/** Payload of a share link, or null when the URL is not one. `?session=` is the older form. */
export function readSharedParam(location: { hash: string; search: string }): string | null {
  const fromHash = new URLSearchParams(location.hash.replace(/^#/, "")).get("session")
  return fromHash ?? new URLSearchParams(location.search).get("session")
}

export type ParseSharedSessionResult =
  | { ok: true; messages: Message[] }
  | { ok: false; error: string }

/**
 * Validates and decodes an inbound `#session=` payload safely without
 * mutating prototypes, crashing on invalid timestamps, or allowing unbounded loads.
 */
export function parseSharedSession(encoded: string, createId: () => string): ParseSharedSessionResult {
  if (!encoded || encoded.length > MAX_SHARED_PAYLOAD_CHARS) {
    return {
      ok: false,
      error: `Shared session link is empty or exceeds the ${Math.floor(MAX_SHARED_PAYLOAD_CHARS / 1000)} KB size limit.`,
    }
  }

  let decoded: unknown
  try {
    decoded = JSON.parse(decodeBase64UrlUtf8(encoded))
  } catch {
    return {
      ok: false,
      error: "Shared session link could not be decoded.",
    }
  }

  if (!decoded || typeof decoded !== "object" || !Array.isArray((decoded as { messages?: unknown }).messages)) {
    return {
      ok: false,
      error: "Shared session link has an invalid format.",
    }
  }

  const rawMessages = (decoded as { messages: unknown[] }).messages.slice(0, MAX_SHARED_MESSAGES)
  const messages: Message[] = []

  for (const item of rawMessages) {
    if (!item || typeof item !== "object") continue
    const m = item as Record<string, unknown>
    if ((m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") continue

    const timestamp =
      m.timestamp === undefined || m.timestamp === null
        ? new Date()
        : toValidDate(m.timestamp, new Date(0))

    messages.push({
      id: typeof m.id === "string" && m.id.trim().length > 0 ? m.id : createId(),
      role: m.role,
      content: m.content,
      timestamp,
      ...(Array.isArray(m.sources) ? { sources: m.sources.filter((s): s is string => typeof s === "string") } : {}),
    })
  }

  if (messages.length === 0) {
    return {
      ok: false,
      error: "Shared session link contains no valid messages.",
    }
  }

  return { ok: true, messages }
}
