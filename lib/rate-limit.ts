interface RateEntry {
  count: number
  resetAt: number
}

const buckets = new Map<string, RateEntry>()

function pruneExpired(now: number) {
  if (buckets.size < 500) return
  for (const [k, v] of buckets.entries()) {
    if (now >= v.resetAt) buckets.delete(k)
  }
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  return 'unknown'
}

export function checkRateLimit(params: {
  request: Request
  namespace: string
  maxRequests: number
  windowMs: number
}): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now()
  pruneExpired(now)

  const ip = getClientIp(params.request)
  const key = `${params.namespace}:${ip}`
  const existing = buckets.get(key)

  if (!existing || now >= existing.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + params.windowMs })
    return { allowed: true, retryAfterSec: 0 }
  }

  if (existing.count >= params.maxRequests) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing.resetAt - now) / 1000)
    )
    return { allowed: false, retryAfterSec }
  }

  existing.count += 1
  return { allowed: true, retryAfterSec: 0 }
}

export function resetRateLimit(request: Request, namespace: string) {
  const ip = getClientIp(request)
  buckets.delete(`${namespace}:${ip}`)
}
