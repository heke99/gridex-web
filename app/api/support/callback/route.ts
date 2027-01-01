import { checkoutRateLimitResponse } from '@/lib/website/checkoutRateLimit'
import { privateJsonResponse, readWebJson, webErrorResponse } from '@/lib/api/webBoundary'
import { checkRateLimit, clientIpFromHeaders } from '@/lib/security/rateLimit'
import { supabaseService } from '@/lib/supabase/service'
import { parseCallback, referralUUID } from '@/lib/support/callback'

export const dynamic = 'force-dynamic'

const unavailable = () => webErrorResponse({
  code: 'callback_unavailable', message: 'Vi kunde inte bekräfta din förfrågan. Försök igen om en stund.',
}, 503)

export async function POST(request: Request) {
  const parsed = await readWebJson(request, { maxBytes: 4096 })
  if (!parsed.ok) return parsed.response
  const result = parseCallback(parsed.value)
  if (!result.params) return webErrorResponse({ code: 'invalid_callback', message: result.error }, 400)

  try {
    const rate = await checkRateLimit(`public-callback:${clientIpFromHeaders(request.headers)}`, {
      limit: 6, windowMs: 15 * 60 * 1000,
    })
    if (!rate.allowed) {
      const { code, init } = checkoutRateLimitResponse(rate)
      const message = code === 'rate_limit_unavailable'
        ? 'Kundservice är tillfälligt otillgänglig. Försök igen om en stund.'
        : 'För många försök. Vänta en stund och försök igen.'
      return webErrorResponse({ code, message }, init.status, init.headers)
    }

    const { data, error } = await supabaseService.rpc('gridex_create_callback_v1', result.params)
    if (error?.message === 'referral_unavailable') {
      return webErrorResponse({ code: 'referral_unavailable', message: 'Länken är inte längre aktiv. Kontakta kundservice i stället.' }, 410)
    }
    if (error?.message === 'idempotency_conflict') {
      return webErrorResponse({ code: 'already_received', message: 'Vi har redan fått en förfrågan med andra uppgifter från det här formuläret.' }, 409)
    }
    if (error || typeof data !== 'string' || !referralUUID.test(data)) return unavailable()
    return privateJsonResponse({ ok: true })
  } catch {
    return unavailable()
  }
}
