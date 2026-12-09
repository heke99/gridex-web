import { NextResponse } from 'next/server'
import { getLivePriceSummary, parseMarketPriceQuery } from '@/lib/gridex/livePrices'
import { stockholmCalendarDate } from '@/lib/website/businessDate'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type ApiError = Error & { status?: number }

export async function GET(req: Request) {
  try {
    const query = new URL(req.url).searchParams
    const selection = parseMarketPriceQuery(query)
    const supabase = selection.postalCode ? await createSupabaseServerClient() : undefined
    const result = await getLivePriceSummary({ ...selection, supabase, signal: req.signal })

    const cacheable = Boolean(selection.area && query.has('date') && result.stats.averageSekPerKwh !== null)
    const maxAge = result.date < stockholmCalendarDate() ? 300 : 60
    return NextResponse.json({ ...result, current: null }, {
      headers: { 'Cache-Control': cacheable ? `public, max-age=0, s-maxage=${maxAge}` : 'private, no-store' },
    })
  } catch (err) {
    if (req.signal.aborted) return new Response(null, { status: 499 })
    const error = err as ApiError
    return NextResponse.json(
      { error: error.message ?? 'Kunde inte hämta dagspriser.' },
      { status: error.status ?? 500 }
    )
  }
}
