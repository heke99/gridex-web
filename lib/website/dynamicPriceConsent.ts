export const DYNAMIC_PRICE_RISK_VERSION = 'dynpris-risk-2026-12'

export const DYNAMIC_PRICE_RISK_INFORMATION = [
  'Priset följer elbörsens pris för varje timme eller kvart och kan ändras kraftigt från en timme eller kvart till nästa.',
  'Vid höga börspriser kan kostnaden bli betydligt högre än med ett fast eller månadsrörligt pris.',
  'Du kan sänka kostnaden genom att flytta förbrukning till timmar eller kvartar med lägre pris.',
  'Du kan när som helst byta till ett annat avtal enligt avtalets villkor.',
] as const

export const DYNAMIC_PRICE_ERROR = 'Läs informationen om riskerna med tim- eller kvartspris och kryssa i den separata rutan för att godkänna dynamiskt elpris. Uppdatera sidan om rutan saknas.'

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** Match Ops dynamicPriceContractType, including its quarter-hour fallback for missing mix data. */
export function requiresDynamicPriceConsent(offer: Record<string, unknown>): boolean {
  const type = offer.contract_type
  if (type !== 'mixed') return type === 'variable_hourly' || type === 'variable_quarterly'
  const snapshot = fields(offer.pricing_snapshot)
  const intervals = [snapshot, fields(snapshot.pricing), fields(snapshot.pricing_snapshot), fields(offer.pricing)]
    .map(price => String(price.interval_resolution ?? ''))
  return intervals.some(value => /hour|quarter/i.test(value)) || !intervals.some(value => /month|day|daily/i.test(value))
}

export type DynamicConsents = {
  dynamic_price_consent: { accepted: true; risk_information_version: typeof DYNAMIC_PRICE_RISK_VERSION }
}

/** Only an explicit check for this risk text counts. Ignore injected fields on other offers. */
export function readDynamicPriceConsent(required: boolean, form: FormData): { consents?: DynamicConsents } | null {
  if (!required) return {}
  const checks = form.getAll('dynamic_price_consent')
  if (checks.length !== 1 || checks[0] !== DYNAMIC_PRICE_RISK_VERSION) return null
  return { consents: { dynamic_price_consent: { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION } } }
}
