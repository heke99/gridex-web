import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { fetchMonthlySpotAverageFromElprisetJustNu, marketSourceTemplate, SpotPriceCoverageError, type MonthlySpotApiAverage } from './elprisetjustnu'
import type { PriceArea } from './types'

type Month = { year: number; month: number; priceArea: PriceArea }
type PublishedMonth = MonthlySpotApiAverage & { revision?: number; verifiedAt?: string }
type MonthState = 'ready' | 'unpublished' | 'partial' | 'unavailable'
const pending = new Map<string, Promise<PublishedMonth | null>>()

export function marketMonthArchiveEnabled() {
  return process.env.GRIDEX_MARKET_MONTH_ARCHIVE_ENABLED === 'true'
}

function publishedMonth(value: Record<string, unknown>, month: Month): PublishedMonth {
  const document = value.document as MonthlySpotApiAverage | null
  if (!document || document.priceArea !== month.priceArea || document.year !== month.year || document.month !== month.month ||
    !Number.isSafeInteger(document.samples) || !Number.isFinite(document.avgSpotOre) ||
    typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
    typeof value.verifiedAt !== 'string' || !Number.isFinite(Date.parse(value.verifiedAt))) {
    throw new Error('Invalid verified market month')
  }
  return { ...document, revision: value.revision, verifiedAt: value.verifiedAt }
}

async function loadMarketMonth(month: Month, sourceKey: string, refresh: boolean): Promise<PublishedMonth | null> {
  const identifiers = { p_source: sourceKey, p_year: month.year, p_month: month.month, p_area: month.priceArea }
  const { data: claim, error } = await supabaseService.rpc('gridex_claim_market_month', { ...identifiers, p_refresh: refresh })
  if (error || !claim) throw new Error('Market month archive is unavailable')
  if (claim.state === 'ready') return publishedMonth(claim, month)
  if (claim.state === 'unpublished') return null
  if (claim.state === 'partial') throw new SpotPriceCoverageError('Prisunderlaget täcker bara delar av månaden.')
  if (claim.state !== 'claimed' || typeof claim.token !== 'string') throw new Error('Market month is being verified or temporarily unavailable')

  const finish = (outcome: MonthState, document: MonthlySpotApiAverage | null) => supabaseService.rpc('gridex_finish_market_month', {
    ...identifiers, p_token: claim.token, p_outcome: outcome, p_document: document,
  })
  let average: MonthlySpotApiAverage | null
  try {
    average = await fetchMonthlySpotAverageFromElprisetJustNu({ ...month, forceFresh: refresh })
  } catch (upstreamError) {
    await finish(upstreamError instanceof SpotPriceCoverageError ? 'partial' : 'unavailable', null)
    throw upstreamError
  }

  const { data: publication, error: publishError } = await finish(average ? 'ready' : 'unpublished', average)
  if (publishError || !publication) throw new Error('Could not verify the market month publication')
  return average ? publishedMonth(publication, month) : null
}

export async function readMarketMonth(month: Month, options: { refresh?: boolean } = {}): Promise<PublishedMonth | null> {
  if (!marketMonthArchiveEnabled()) return fetchMonthlySpotAverageFromElprisetJustNu(month)
  const sourceKey = createHash('sha256').update(marketSourceTemplate()).digest('hex')
  const refresh = options.refresh === true
  const key = `${sourceKey}:${month.year}:${month.month}:${month.priceArea}:${refresh}`
  const existing = pending.get(key)
  if (existing) return existing
  const reading = loadMarketMonth(month, sourceKey, refresh)
  pending.set(key, reading)
  try { return await reading }
  finally { pending.delete(key) }
}
