import type { RateLimitResult } from '@/lib/security/rateLimit'

export function checkoutRateLimitResponse(rate: RateLimitResult) {
  const unavailable = rate.source === 'unavailable'
  return {
    code: unavailable ? 'rate_limit_unavailable' : 'rate_limited',
    init: {
      status: unavailable ? 503 : 429,
      headers: {
        'Cache-Control': 'private, no-store',
        'Retry-After': String(Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000))),
      },
    },
  }
}
