import { createHash } from 'node:crypto'
import { unstable_cache } from 'next/cache.js'
import type { PriceArea } from '@/lib/gridex/pricing/types'
import {
  fetchDayAheadPrices,
  getLivePriceSummary,
  isCompleteMarketDay,
  type LivePriceEntry,
  type LivePriceSummary,
} from '@/lib/gridex/livePrices'
import { fetchMonthlySpotAverageFromElprisetJustNu, marketSourceTemplate } from '@/lib/gridex/pricing/elprisetjustnu'
import { marketMonthArchiveEnabled, readMarketMonth } from '@/lib/gridex/pricing/marketMonthArchive'

/**
 * Informational-only adapter for generic SE1–SE4 and historical pages.
 * It must never be imported by checkout, quote, customer application or invoice code.
 */
export const GENERIC_MARKET_INFORMATION_NOTICE =
  'Exklusive Gridex avtalsavgifter, moms, skatter och elnätsavgifter. Kan inte användas som avtals- eller faktureringspris.'

const sourceCacheKey = createHash('sha256')
  .update(marketSourceTemplate())
  .digest('hex')

// The saved prices below never expire. An entry that expires is refreshed after
// the page has been streamed, when the function is already suspended: every visit
// then asked the source again and logged a failed request. Only complete days and
// months are saved, and their published prices no longer change.
const KEEP = { revalidate: false } as const

class PartialMarketDay extends Error {
  readonly entries: LivePriceEntry[]

  constructor(entries: LivePriceEntry[]) {
    super('Prisunderlaget täcker inte hela dygnet.')
    this.entries = entries
  }
}

const readCompleteMarketDay = unstable_cache(
  async (date: string, area: PriceArea) => {
    const entries = await fetchDayAheadPrices({ area, date })
    if (!isCompleteMarketDay(entries, date)) throw new PartialMarketDay(entries)
    return entries
  },
  ['public-market-day-v1', sourceCacheKey],
  KEEP,
)

export async function getGenericCurrentMarketInformation(input: {
  area: PriceArea
  date?: string | null
}): Promise<LivePriceSummary> {
  const result = await getLivePriceSummary({
    ...input,
    readDay: async ({ area, date }) => {
      try {
        return await readCompleteMarketDay(date, area)
      } catch (error) {
        // Shown as it is now, and asked for again at the next visit.
        if (error instanceof PartialMarketDay) return error.entries
        throw error
      }
    },
  })
  return { ...result, disclaimer: GENERIC_MARKET_INFORMATION_NOTICE }
}

class MonthlyMarketInformationNotPublished extends Error {}

const readPublishedMonthlyMarketInformation = unstable_cache(
  async (year: number, month: number, priceArea: PriceArea) => {
    const result = await fetchMonthlySpotAverageFromElprisetJustNu({ year, month, priceArea })
    if (!result) throw new MonthlyMarketInformationNotPublished()
    return result
  },
  // Entries saved as v1 expire, so they are left behind.
  ['public-monthly-spot-average-v2', sourceCacheKey],
  KEEP,
)

export async function getGenericMonthlyMarketInformation(input: {
  year: number
  month: number
  priceArea: PriceArea
}) {
  if (marketMonthArchiveEnabled()) return readMarketMonth(input)
  try {
    return await readPublishedMonthlyMarketInformation(input.year, input.month, input.priceArea)
  } catch (error) {
    // A month with no publication has no reusable representation.
    if (error instanceof MonthlyMarketInformationNotPublished) return null
    throw error
  }
}
