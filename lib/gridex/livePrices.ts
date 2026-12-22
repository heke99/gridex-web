import type { SupabaseClient } from '@supabase/supabase-js'
import type { PriceArea } from '@/lib/gridex/pricing/types'
import { fetchAvailableSpotSamples } from '@/lib/gridex/pricing/elprisetjustnu'
import { isStrictCalendarDate, stockholmCalendarDate, stockholmDayBounds } from '@/lib/website/businessDate'
import {
  assertPostalCode,
  isPriceArea,
  resolvePriceAreaForPostalCode,
} from '@/lib/gridex/postalAreas'

export type LivePriceEntry = {
  sekPerKwh: number
  eurPerKwh: number | null
  exchangeRate: number | null
  timeStart: string
  timeEnd: string
}

export type LivePriceSummary = {
  source: 'elprisetjustnu'
  sourceLabel: string
  priceArea: PriceArea
  postalCode: string | null
  date: string
  current: LivePriceEntry | null
  entries: LivePriceEntry[]
  stats: {
    averageSekPerKwh: number | null
    averageOrePerKwh: number | null
    minSekPerKwh: number | null
    maxSekPerKwh: number | null
    samples: number
  }
  disclaimer: string
}

function parseIsoDate(input?: string | null, now = new Date()): string {
  if (!input) return stockholmCalendarDate(now)
  if (!isStrictCalendarDate(input)) {
    throw Object.assign(new Error('Datum måste anges som YYYY-MM-DD.'), {
      status: 400,
    })
  }

  return input
}

export function parseMarketPriceQuery(params: URLSearchParams) {
  const area = params.get('area')
  const postalCode = params.get('postalCode')
  if ((area === null) === (postalCode === null) ||
    ['area', 'postalCode', 'date'].some((key) => params.getAll(key).length > 1)) {
    throw Object.assign(new Error('Ange ett elområde eller ett postnummer.'), { status: 400 })
  }
  if (area !== null && !isPriceArea(area)) throw Object.assign(new Error('Ogiltigt elområde.'), { status: 400 })
  return { area, postalCode: postalCode === null ? null : assertPostalCode(postalCode), date: parseIsoDate(params.get('date')) }
}

function currentEntry(entries: LivePriceEntry[], now = new Date()) {
  const nowMs = now.getTime()
  return (
    entries.find((entry) => {
      const start = new Date(entry.timeStart).getTime()
      const end = new Date(entry.timeEnd).getTime()
      return Number.isFinite(start) && Number.isFinite(end) && start <= nowMs && end > nowMs
    }) ?? null
  )
}

export function isCompleteMarketDay(entries: LivePriceEntry[], date: string): boolean {
  const bounds = stockholmDayBounds(date)
  let coveredUntil = bounds.start
  for (const entry of entries) {
    if (Date.parse(entry.timeStart) !== coveredUntil) return false
    coveredUntil = Date.parse(entry.timeEnd)
  }
  return coveredUntil === bounds.end
}

function stats(entries: LivePriceEntry[], date: string): LivePriceSummary['stats'] {
  if (!isCompleteMarketDay(entries, date)) {
    return {
      averageSekPerKwh: null,
      averageOrePerKwh: null,
      minSekPerKwh: null,
      maxSekPerKwh: null,
      samples: entries.length,
    }
  }

  const values = entries.map((entry) => entry.sekPerKwh)
  const durations = entries.map((entry) => Date.parse(entry.timeEnd) - Date.parse(entry.timeStart))
  const avg = values.reduce((sum, value, index) => sum + value * durations[index], 0) / durations.reduce((sum, duration) => sum + duration, 0)

  return {
    averageSekPerKwh: avg,
    averageOrePerKwh: avg * 100,
    minSekPerKwh: Math.min(...values),
    maxSekPerKwh: Math.max(...values),
    samples: values.length,
  }
}

export async function fetchDayAheadPrices(params: {
  area: PriceArea
  date?: string | null
  signal?: AbortSignal
}): Promise<LivePriceEntry[]> {
  if (!isPriceArea(params.area)) throw Object.assign(new Error('Ogiltigt elområde.'), { status: 400 })
  const date = parseIsoDate(params.date)
  const [year, month, day] = date.split('-').map(Number)
  try {
    const samples = await fetchAvailableSpotSamples({ year, month, day, area: params.area, signal: params.signal })
    return samples.map((sample) => ({
      sekPerKwh: sample.sekPerKwh,
      eurPerKwh: sample.eurPerKwh,
      exchangeRate: sample.exchangeRate,
      timeStart: new Date(sample.startMs).toISOString(),
      timeEnd: new Date(sample.endMs).toISOString(),
    }))
  } catch (error) {
    params.signal?.throwIfAborted()
    throw Object.assign(new Error('Priskällan är tillfälligt otillgänglig.', { cause: error }), { status: 502 })
  }
}

export async function getLivePriceSummary(params: {
  supabase?: SupabaseClient
  postalCode?: string | null
  area?: string | null
  date?: string | null
  now?: Date
  signal?: AbortSignal
  readDay?: (day: { area: PriceArea; date: string; signal?: AbortSignal }) => Promise<LivePriceEntry[]>
}): Promise<LivePriceSummary> {
  let priceArea: PriceArea
  let postalCode: string | null = null

  if (params.area && !isPriceArea(params.area)) throw Object.assign(new Error('Ogiltigt elområde.'), { status: 400 })
  if (params.area && isPriceArea(params.area)) {
    priceArea = params.area
  } else if (params.postalCode) {
    if (!params.supabase) throw new Error('Postnummeruppslagningen är otillgänglig.')
    const resolved = await resolvePriceAreaForPostalCode(
      params.supabase,
      params.postalCode
    )
    priceArea = resolved.priceArea
    postalCode = resolved.postalCode
  } else {
    throw Object.assign(new Error('Ange area eller postalCode.'), {
      status: 400,
    })
  }

  const date = parseIsoDate(params.date, params.now)
  const entries = await (params.readDay ?? fetchDayAheadPrices)({
    area: priceArea,
    date,
    signal: params.signal,
  })

  return {
    source: 'elprisetjustnu',
    sourceLabel: 'Elpriset just nu.se',
    priceArea,
    postalCode,
    date,
    current: currentEntry(entries, params.now),
    entries,
    stats: stats(entries, date),
    disclaimer:
      'Priserna kommer från elprisetjustnu.se och visas utan moms, skatter, elnätsavgifter och elhandlarens påslag.',
  }
}
