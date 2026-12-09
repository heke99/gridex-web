import { NextResponse } from 'next/server'
import { getLivePriceSummary, parseMarketPriceQuery } from '@/lib/gridex/livePrices'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type ApiError = Error & { status?: number }

export async function GET(req: Request) {
  try {
    const query = new URL(req.url).searchParams
    const selection = parseMarketPriceQuery(query)
    const supabase = selection.postalCode ? await createSupabaseServerClient() : undefined
    const result = await getLivePriceSummary({ ...selection, supabase, signal: req.signal })

    return NextResponse.json(result)
  } catch (err) {
    if (req.signal.aborted) return new Response(null, { status: 499 })
    const error = err as ApiError
    return NextResponse.json(
      { error: error.message ?? 'Kunde inte hämta livepris.' },
      { status: error.status ?? 500 }
    )
  }
}
