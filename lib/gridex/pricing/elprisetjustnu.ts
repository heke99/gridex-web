import type { PriceArea } from './types'
import { isStrictCalendarDate, stockholmDayBounds } from '@/lib/website/businessDate'

export type ElprisetJustNuEntry = {
  SEK_per_kWh?: unknown
  EUR_per_kWh?: unknown
  EXR?: unknown
  time_start?: unknown
  time_end?: unknown
}


export type SpotPriceInterval = {
  time_start: string
  time_end: string
  duration_minutes: number
  amount_ore_per_kwh: number
}

export type SpotApiAverage = {
  source: 'elprisetjustnu_api'
  priceArea: PriceArea
  year: number
  month: number
  day?: number
  avgSpotOre: number
  samples: number
  intervalMinutes: number | null
  sourceSamples: number
  sourceIntervalMinutes: number | null
  avgSpotEurPerKwh: number | null
  exchangeRate: number | null
  periodStart: string
  periodEnd: string
}

export type MonthlySpotApiAverage = SpotApiAverage & {
  day?: never
}

export type DailySpotApiAverage = SpotApiAverage & {
  day: number
}

type SpotSample = {
  sekPerKwh: number
  eurPerKwh: number | null
  exchangeRate: number | null
  durationMinutes: number
  startMs: number
  endMs: number
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function apiNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null
  const parsed = Number(value.trim().replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

function apiTimeoutMs(): number {
  const configured = apiNumber(process.env.SPOT_PRICE_API_TIMEOUT_MS)
  return configured !== null && configured >= 1_000 && configured <= 30_000
    ? Math.round(configured)
    : 8_000
}

export function marketSourceTemplate(): string {
  return process.env.SPOT_PRICE_API_URL_TEMPLATE ??
    'https://www.elprisetjustnu.se/api/v1/prices/{YEAR}/{MONTH}-{DAY}_{AREA}.json'
}

function marketUrl(params: {
  year: number
  month: number
  day: number
  area: PriceArea
}): string {
  return marketSourceTemplate()
    .replaceAll('{YEAR}', String(params.year))
    .replaceAll('{MONTH}', pad2(params.month))
    .replaceAll('{DAY}', pad2(params.day))
    .replaceAll('{AREA}', params.area)
}

const stockholmOffset = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Stockholm', timeZoneName: 'shortOffset' })

function parseMarketInstant(value: unknown): number {
  if (typeof value !== 'string') return NaN
  const match = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(Z|\+00:00|\+01:00|\+02:00)$/.exec(value)
  if (!match || !isStrictCalendarDate(match[1])) return NaN
  const instant = Date.parse(value)
  if (!Number.isFinite(instant) || match[2] === 'Z' || match[2] === '+00:00') return instant
  const offset = stockholmOffset.formatToParts(instant).find(part => part.type === 'timeZoneName')?.value
  return offset === `GMT+${Number(match[2].slice(1, 3))}` ? instant : NaN
}

function parsedTimeRange(entry: ElprisetJustNuEntry): {
  durationMinutes: number
  startMs: number
  endMs: number
} | null {
  const start = parseMarketInstant(entry.time_start)
  const end = parseMarketInstant(entry.time_end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  const minutes = (end - start) / 60_000
  return Number.isFinite(minutes) && minutes > 0 && minutes <= 180
    ? { durationMinutes: minutes, startMs: start, endMs: end }
    : null
}

function parseSample(entry: unknown): SpotSample | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  const row = entry as ElprisetJustNuEntry
  const sekPerKwh = apiNumber(row.SEK_per_kWh)
  if (sekPerKwh === null) return null
  const time = parsedTimeRange(row)
  if (!time) return null
  return {
    sekPerKwh,
    eurPerKwh: apiNumber(row.EUR_per_kWh),
    exchangeRate: apiNumber(row.EXR),
    ...time,
  }
}

function representativeIntervalMinutes(samples: SpotSample[]): number | null {
  const durations = samples
    .map((sample) => sample.durationMinutes)
    .filter((value) => Number.isFinite(value) && value >= 5)
    .map((value) => Math.round(value))
    .sort((a, b) => a - b)
  if (!durations.length) return null
  return durations[Math.floor(durations.length / 2)] ?? null
}

function weightedAverage(
  samples: SpotSample[],
  selector: (sample: SpotSample) => number | null,
): number | null {
  if (!samples.length) return null
  const usable = samples.filter((sample) => selector(sample) !== null)
  const totalMinutes = usable.reduce((sum, sample) => sum + sample.durationMinutes, 0)
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return null
  const weighted = usable.reduce(
    (sum, sample) => sum + (selector(sample) ?? 0) * sample.durationMinutes,
    0,
  )
  return weighted / totalMinutes
}

function weightedAverageOre(samples: SpotSample[]): number | null {
  const average = weightedAverage(samples, (sample) => sample.sekPerKwh)
  return average === null ? null : Number((average * 100).toFixed(6))
}

function averageEurPerKwh(samples: SpotSample[]): number | null {
  const average = weightedAverage(samples, (sample) => sample.eurPerKwh)
  return average === null ? null : Number(average.toFixed(8))
}

function averageExchangeRate(samples: SpotSample[]): number | null {
  const average = weightedAverage(samples, (sample) => sample.exchangeRate)
  return average === null ? null : Number(average.toFixed(8))
}

export class SpotPriceCoverageError extends Error {}

function validateSampleTimeline(samples: SpotSample[], date: string): SpotSample[] {
  const ordered = [...samples].sort((a, b) => a.startMs - b.startMs)
  const bounds = stockholmDayBounds(date)
  if (ordered.some((sample) => sample.startMs < bounds.start || sample.endMs > bounds.end ||
    ![15, 60].includes(sample.durationMinutes) || sample.durationMinutes !== ordered[0]?.durationMinutes ||
    sample.startMs % (sample.durationMinutes * 60_000) !== 0)) {
    throw new Error('Elprisetjustnu API returnerade prisintervall utanför dygnet eller med ogiltig upplösning.')
  }
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]
    const current = ordered[index]
    if (!previous || !current) continue
    if (current.startMs < previous.endMs) {
      throw new Error('Elprisetjustnu API returnerade överlappande prisintervall.')
    }
  }
  return ordered
}

type SpotDayRequest = {
  year: number
  month: number
  day: number
  area: PriceArea
  signal?: AbortSignal
  forceFresh?: boolean
}

async function loadDailySpotSamples(params: SpotDayRequest): Promise<SpotSample[]> {
  if (!['SE1', 'SE2', 'SE3', 'SE4'].includes(params.area) || !isStrictCalendarDate(`${params.year}-${pad2(params.month)}-${pad2(params.day)}`)) throw new Error('Ogiltigt datum eller elområde.')
  const date = `${params.year}-${pad2(params.month)}-${pad2(params.day)}`
  const today = stockholmDateParts()
  const historical = date < `${today.year}-${pad2(today.month)}-${pad2(today.day)}`
  const requestInit: RequestInit & { next?: { revalidate: number } } = {
    headers: { accept: 'application/json' },
    ...(params.forceFresh ? { cache: 'no-store' } : { next: { revalidate: historical ? 300 : 60 } }),
    signal: params.signal
      ? AbortSignal.any([params.signal, AbortSignal.timeout(apiTimeoutMs())])
      : AbortSignal.timeout(apiTimeoutMs()),
  }
  const response = await fetch(marketUrl(params), requestInit)

  if (response.status === 404) return []

  if (!response.ok) {
    throw new Error(
      `Elprisetjustnu API svarade med ${response.status} för ${params.area} ${params.year}-${pad2(params.month)}-${pad2(params.day)}.`,
    )
  }

  const data = (await response.json()) as unknown
  if (!Array.isArray(data)) {
    throw new Error('Elprisetjustnu API returnerade ett ogiltigt prisformat.')
  }

  const samples = data.map(parseSample).filter((sample): sample is SpotSample => Boolean(sample))
  if (samples.length !== data.length) {
    throw new Error('Elprisetjustnu API saknade giltiga SEK-priser eller tidsintervall.')
  }
  return validateSampleTimeline(samples, date)
}

const pendingSpotDays = new Map<string, {
  controller: AbortController
  promise: Promise<SpotSample[]>
  readers: number
}>()

export async function fetchAvailableSpotSamples(params: SpotDayRequest): Promise<SpotSample[]> {
  params.signal?.throwIfAborted()
  const key = `${marketUrl(params)}:${params.forceFresh ? 'fresh' : 'cache'}`
  let pending = pendingSpotDays.get(key)
  if (!pending) {
    const controller = new AbortController()
    const promise = loadDailySpotSamples({ ...params, signal: controller.signal }).finally(() => {
      controller.abort()
      if (pendingSpotDays.get(key)?.controller === controller) pendingSpotDays.delete(key)
    })
    pending = { controller, promise, readers: 0 }
    pendingSpotDays.set(key, pending)
  }
  const reading = pending
  reading.readers += 1
  return new Promise((resolve, reject) => {
    function release() {
      params.signal?.removeEventListener('abort', abort)
      reading.readers -= 1
      if (reading.readers === 0 && pendingSpotDays.get(key) === reading) {
        pendingSpotDays.delete(key)
        reading.controller.abort()
      }
    }
    function abort() {
      release()
      reject(params.signal?.reason)
    }
    params.signal?.addEventListener('abort', abort, { once: true })
    reading.promise.then((samples) => {
      if (params.signal?.aborted) return
      release()
      resolve(samples)
    }, (error) => {
      if (params.signal?.aborted) return
      release()
      reject(error)
    })
  })
}

async function fetchDailySpotSamples(params: SpotDayRequest): Promise<SpotSample[]> {
  const samples = await fetchAvailableSpotSamples(params)
  if (!samples.length) return samples
  const bounds = stockholmDayBounds(`${params.year}-${pad2(params.month)}-${pad2(params.day)}`)
  const coveredMs = samples.reduce((sum, sample) => sum + sample.endMs - sample.startMs, 0)
  if (coveredMs !== bounds.end - bounds.start) {
    throw new SpotPriceCoverageError('Elprisetjustnu API returnerade inte ett komplett marknadsdygn.')
  }
  return samples
}

export function stockholmDateParts(now = new Date()): {
  year: number
  month: number
  day: number
} {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now)
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const month = Number(parts.find((part) => part.type === 'month')?.value)
  const day = Number(parts.find((part) => part.type === 'day')?.value)
  if ([year, month, day].every(Number.isFinite)) return { year, month, day }
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
}

export async function fetchDailySpotSeriesFromElprisetJustNu(params: {
  year: number
  month: number
  day: number
  priceArea: PriceArea
}): Promise<SpotPriceInterval[]> {
  const samples = await fetchDailySpotSamples({
    year: params.year,
    month: params.month,
    day: params.day,
    area: params.priceArea,
  })
  return samples.map((sample) => ({
    time_start: new Date(sample.startMs).toISOString(),
    time_end: new Date(sample.endMs).toISOString(),
    duration_minutes: sample.durationMinutes,
    amount_ore_per_kwh: Number((sample.sekPerKwh * 100).toFixed(6)),
  }))
}

export async function fetchDailySpotAverageFromElprisetJustNu(params: {
  year: number
  month: number
  day: number
  priceArea: PriceArea
  reportingIntervalMinutes?: 15 | 60
}): Promise<DailySpotApiAverage | null> {
  const samples = await fetchDailySpotSamples({
    year: params.year,
    month: params.month,
    day: params.day,
    area: params.priceArea,
  })
  const avgSpotOre = weightedAverageOre(samples)
  if (avgSpotOre === null) return null

  const marketIntervalMinutes = representativeIntervalMinutes(samples)
  const totalDurationMinutes = samples.reduce((sum, sample) => sum + sample.durationMinutes, 0)
  const reportingIntervalMinutes = params.reportingIntervalMinutes ?? marketIntervalMinutes
  const reportedSamples = reportingIntervalMinutes && reportingIntervalMinutes > 0
    ? Math.round(totalDurationMinutes / reportingIntervalMinutes)
    : samples.length

  return {
    source: 'elprisetjustnu_api',
    priceArea: params.priceArea,
    year: params.year,
    month: params.month,
    day: params.day,
    avgSpotOre,
    samples: reportedSamples,
    intervalMinutes: reportingIntervalMinutes,
    sourceSamples: samples.length,
    sourceIntervalMinutes: marketIntervalMinutes,
    avgSpotEurPerKwh: averageEurPerKwh(samples),
    exchangeRate: averageExchangeRate(samples),
    periodStart: `${params.year}-${pad2(params.month)}-${pad2(params.day)}`,
    periodEnd: `${params.year}-${pad2(params.month)}-${pad2(params.day)}`,
  }
}

async function calculateMonthlySpotAverage(params: {
  year: number
  month: number
  priceArea: PriceArea
  throughDay?: number
  forceFresh?: boolean
}): Promise<MonthlySpotApiAverage | null> {
  const calendarDayCount = daysInMonth(params.year, params.month)
  const dayCount = params.throughDay === undefined
    ? calendarDayCount
    : Math.min(calendarDayCount, Math.max(1, Math.floor(params.throughDay)))
  const days = Array.from({ length: dayCount }, (_, index) => index + 1)
  const dailySamples: SpotSample[][] = new Array(dayCount)
  let cursor = 0
  const controller = new AbortController()
  try {
    await Promise.all(Array.from({ length: Math.min(4, dayCount) }, async () => {
      while (!controller.signal.aborted && cursor < days.length) {
        const index = cursor++
        try {
          dailySamples[index] = await fetchDailySpotSamples({
            year: params.year,
            month: params.month,
            day: days[index],
            area: params.priceArea,
            signal: controller.signal,
            forceFresh: params.forceFresh,
          })
        } catch (error) {
          controller.abort(error)
          throw error
        }
      }
    }))
  } finally {
    controller.abort()
  }

  const missingDays = dailySamples.flatMap((samples, index) =>
    samples.length ? [] : [index + 1],
  )
  if (missingDays.length === dayCount) return null
  if (missingDays.length) {
    throw new SpotPriceCoverageError(
      `Elprisetjustnu saknar prisdata för ${params.priceArea} ${params.year}-${pad2(params.month)} dag ${missingDays.join(', ')}.`,
    )
  }

  const samples = dailySamples.flat()
  const avgSpotOre = weightedAverageOre(samples)
  if (avgSpotOre === null) return null

  return {
    source: 'elprisetjustnu_api',
    priceArea: params.priceArea,
    year: params.year,
    month: params.month,
    avgSpotOre,
    samples: samples.length,
    intervalMinutes: representativeIntervalMinutes(samples),
    sourceSamples: samples.length,
    sourceIntervalMinutes: representativeIntervalMinutes(samples),
    avgSpotEurPerKwh: averageEurPerKwh(samples),
    exchangeRate: averageExchangeRate(samples),
    periodStart: `${params.year}-${pad2(params.month)}-01`,
    periodEnd: `${params.year}-${pad2(params.month)}-${pad2(dayCount)}`,
  }
}

// Share concurrent calculations and retain a bounded number of short-lived aggregates.
const monthlyCache = new Map<string, { expires: number; result: Promise<MonthlySpotApiAverage | null> }>()
export function fetchMonthlySpotAverageFromElprisetJustNu(params: {
  year: number; month: number; priceArea: PriceArea; throughDay?: number; forceFresh?: boolean
}): Promise<MonthlySpotApiAverage | null> {
  if (!['SE1', 'SE2', 'SE3', 'SE4'].includes(params.priceArea)) throw new Error('Ogiltigt elområde.')
  if (!Number.isInteger(params.year) || params.year < 2000 || params.year > 2100 || !Number.isInteger(params.month) || params.month < 1 || params.month > 12 ||
    (params.throughDay !== undefined && (!Number.isInteger(params.throughDay) || params.throughDay < 1 || params.throughDay > daysInMonth(params.year, params.month)))) {
    return Promise.reject(new TypeError('Ogiltig marknadsmånad eller dag.'))
  }
  const key = `${marketUrl({ ...params, area: params.priceArea, day: 1 })}:${params.throughDay ?? 'full'}`
  const now = Date.now()
  for (const [key, entry] of monthlyCache) if (entry.expires <= now) monthlyCache.delete(key)
  const cached = params.forceFresh ? undefined : monthlyCache.get(key)
  if (cached) return cached.result
  if (monthlyCache.size >= 24) monthlyCache.delete(monthlyCache.keys().next().value!)
  const result = calculateMonthlySpotAverage(params)
  monthlyCache.set(key, { expires: now + 5 * 60_000, result })
  const discard = () => { if (monthlyCache.get(key)?.result === result) monthlyCache.delete(key) }
  void result.then(average => { if (!average) discard() }, discard)
  return result
}
