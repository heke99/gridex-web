import { isStrictCalendarDate } from './businessDate'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function text(value: unknown, maximum = 240) {
  return typeof value === 'string' && value.trim() && value.length <= maximum ? value.trim() : null
}

function money(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function websitePriceEvidence(value: unknown) {
  const snapshot = record(value)
  const reference = text(snapshot.pricing_snapshot_reference)
  const version = text(snapshot.pricing_snapshot_schema_version)
  const startDate = snapshot.start_date
  const priceArea = snapshot.priceArea ?? snapshot.price_area_code
  const monthlyNet = money(snapshot.totalMonthlyCostSek)
  const monthlyGross = money(snapshot.totalMonthlyCostInclVatSek)
  if (!reference || !version || !isStrictCalendarDate(startDate) || typeof priceArea !== 'string' || !/^SE[1-4]$/.test(priceArea) ||
      monthlyNet === null || monthlyGross === null || !['consumption', 'production'].includes(String(snapshot.energy_direction))) return null

  const rows = record(snapshot.specification).canonicalLines
  const lines = Array.isArray(rows) && rows.length <= 32 ? rows.map(value => {
    const row = record(value)
    const name = text(row.name, 120)
    const net = money(row.amountExVat)
    const gross = money(row.amountIncVat)
    return name && net !== null && gross !== null ? { name, net, gross } : null
  }) : []
  return { reference, version, date: startDate, priceArea, monthlyNet, monthlyGross,
    revision: Number.isSafeInteger(snapshot.publication_revision) ? snapshot.publication_revision as number : null,
    binding: snapshot.is_binding === true && record(snapshot.settlement).energy_price_locked_at_signup === true,
    production: snapshot.energy_direction === 'production', lines: lines.every(line => line !== null) ? lines : [] }
}

export type WebsitePriceEvidence = NonNullable<ReturnType<typeof websitePriceEvidence>>

export function isWebsitePriceEvidence(value: unknown): value is WebsitePriceEvidence {
  const row = record(value)
  return Boolean(text(row.reference) && text(row.version) && isStrictCalendarDate(row.date) &&
    typeof row.priceArea === 'string' && /^SE[1-4]$/.test(row.priceArea) && money(row.monthlyNet) !== null && money(row.monthlyGross) !== null &&
    (row.revision === null || Number.isSafeInteger(row.revision)) && typeof row.binding === 'boolean' && typeof row.production === 'boolean' &&
    Array.isArray(row.lines) && row.lines.length <= 32 && row.lines.every(value => {
      const line = record(value)
      return text(line.name, 120) && money(line.net) !== null && money(line.gross) !== null
    }))
}
