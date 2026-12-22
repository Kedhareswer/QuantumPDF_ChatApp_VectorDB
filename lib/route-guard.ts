/**
 * Shared protection for routes that do work on a caller's behalf: only pages
 * served by this deployment may call them, and each client IP is rate-limited.
 * Counters live in one server instance's memory, so the limit is approximate.
 */
import { checkRateLimit } from "./guardrails"
import { clientIp, isSameOrigin } from "./server-key-guard"

export function guardRoute(
  request: { headers: Headers; url: string },
  { name, perMinute }: { name: string; perMinute: number },
): { status: number; error: string } | null {
  if (!isSameOrigin(request.headers, request.url)) {
    return { status: 403, error: "This endpoint is only available to the app itself." }
  }
  const limit = checkRateLimit(`route:${name}:${clientIp(request.headers)}`, { windowMs: 60_000, maxRequests: perMinute })
  return limit.allowed ? null : { status: 429, error: "Too many requests. Wait a minute and try again." }
}
