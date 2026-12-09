import { NextResponse } from 'next/server'
import { fetchMonthlySpotAverageFromElprisetJustNu, SpotPriceCoverageError, stockholmDateParts } from '@/lib/gridex/pricing/elprisetjustnu'
import { isPriceArea } from '@/lib/gridex/postalAreas'
import { prevYearMonth } from '@/lib/gridex/pricing/validators'
import { readMarketMonth } from '@/lib/gridex/pricing/marketMonthArchive'

export const dynamic = 'force-dynamic'

function parsePeriodPart(value: string | null, fallback: number, min: number, max: number): number | null {
  if (value === null) return fallback
  if (!/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return parsed >= min && parsed <= max ? parsed : null
}

function invalidField(field: string) {
  return NextResponse.json({ error: 'Ogiltigt värde för elområde eller period.', field }, { status: 400 })
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const now = new Date()
  const fallback = prevYearMonth(now)
  for (const field of ['area', 'year', 'month']) {
    if (searchParams.getAll(field).length > 1) return invalidField(field)
  }
  const area = (searchParams.get('area') ?? 'SE3').toUpperCase()
  if (!isPriceArea(area)) return invalidField('area')
  const year = parsePeriodPart(searchParams.get('year'), fallback.year, 2020, 2100)
  if (year === null) return invalidField('year')
  const month = parsePeriodPart(searchParams.get('month'), fallback.month, 1, 12)
  if (month === null) return invalidField('month')
  if (searchParams.has('year') !== searchParams.has('month')) return invalidField(searchParams.has('year') ? 'month' : 'year')
  const current = stockholmDateParts(now)
  const period = year * 12 + month
  const currentPeriod = current.year * 12 + current.month
  if (period > currentPeriod) return invalidField('month')
  const monthInProgress = period === currentPeriod

  try {
    const selection = { year, month, priceArea: area }
    const average = monthInProgress
      ? current.day === 1 ? null : await fetchMonthlySpotAverageFromElprisetJustNu({ ...selection, throughDay: current.day - 1 })
      : await readMarketMonth(selection)
    if (!average) {
      return NextResponse.json({
        error: 'Spotpris saknas för vald period och elområde.',
        code: 'spot_prices_not_published',
      }, { status: 404 })
    }

    return NextResponse.json({
      priceArea: area,
      year,
      month,
      avgSpotOre: average.avgSpotOre,
      samples: average.samples,
      source: average.source,
      periodStart: average.periodStart,
      periodEnd: average.periodEnd,
      coverage: monthInProgress ? 'month_to_date' : 'complete_month',
    })
  } catch (error) {
    if (error instanceof SpotPriceCoverageError) {
      return NextResponse.json({
        error: 'Prisunderlaget täcker bara delar av månaden.',
        code: 'spot_prices_incomplete',
      }, { status: 422 })
    }
    return NextResponse.json({
      error: 'Priskällan är tillfälligt otillgänglig. Försök igen om en stund.',
      code: 'spot_provider_unavailable',
    }, { status: 503 })
  }
}
