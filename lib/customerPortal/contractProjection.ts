import { stockholmValidityStatus } from '../website/businessDate'

export function customerContractPriceModel(type: unknown): 'mixed' | 'market' | 'fixed' | 'unknown' {
  if (type === 'mix' || type === 'mixed') return 'mixed'
  if (type === 'fixed' || type === 'monthly_fixed') return 'fixed'
  if ([
    'variable_spot', 'variable_monthly', 'spot_monthly', 'variable_hourly', 'spot_hourly',
    'variable_quarterly', 'spot_quarterly', 'quarter_hourly', 'portfolio', 'portfolio_managed',
  ].includes(String(type))) return 'market'
  return 'unknown'
}

export function customerContractProjection(row: Record<string, unknown>, now = new Date()) {
  const text = (key: string) => {
    const value = row[key]
    return typeof value === 'string' ? value.trim() || null : null
  }
  const number = (key: string) => {
    const value = row[key]
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    return typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim()) && Number.isFinite(Number(value)) ? Number(value) : null
  }
  const status = text('status')
  const direction = text('energy_direction')
  const requestedStartDate = text('requested_start_date')
  const confirmedStartDate = text('confirmed_start_date')
  const actualStartDate = text('actual_start_date')
  const startDate = text('start_date')
  const endDate = text('end_date')
  const start = stockholmValidityStatus({ validFrom: actualStartDate ?? confirmedStartDate ?? startDate, now })
  const end = stockholmValidityStatus({ validTo: endDate, now })
  const finalStatus = Boolean(status && ['terminated', 'cancelled', 'expired', 'rejected', 'ended'].includes(status))
  const lifecycle: 'ended' | 'current' | 'upcoming' | 'unconfirmed' = finalStatus ? 'ended' :
    status === 'active' && start === 'active' && end === 'active' ? 'current' :
    status === 'signed' && start === 'not_started' && !actualStartDate && end === 'active' ? 'upcoming' : 'unconfirmed'
  return {
    facilityReference: text('facility_reference'),
    status, lifecycle, requestedStartDate, confirmedStartDate, actualStartDate, startDate, endDate,
    pricing: {
      energy_direction: direction === 'consumption' || direction === 'production' ? direction : null,
      contract_type: text('contract_type'), price_area: text('price_area'),
      monthly_fee_sek: number('monthly_fee_sek'), invoice_fee_sek: number('invoice_fee_sek'),
      fixed_price_ore_per_kwh: number('fixed_price_ore_per_kwh'), markup_ore_per_kwh: number('markup_ore_per_kwh'),
      variable_fee_ore_per_kwh: number('variable_fee_ore_per_kwh'), binding_months: number('binding_months'),
      ...(number('notice_days') == null ? {} : { notice_days: number('notice_days') }),
      notice_months: number('notice_months'), auto_renew_enabled: typeof row.auto_renew_enabled === 'boolean' ? row.auto_renew_enabled : null,
      withdrawal_deadline_at: text('withdrawal_deadline_at'), signature_snapshot_sha256: text('signature_snapshot_sha256'),
    },
  }
}

export function customerContractProjections(rows: readonly Record<string, unknown>[]) {
  const now = new Date()
  const contracts = rows.map(row => customerContractProjection(row, now))
  const siteDirections = new Map<string, typeof contracts>()
  for (const contract of contracts) {
    const direction = contract.pricing.energy_direction
    if (contract.lifecycle !== 'current' || !contract.facilityReference || !direction) continue
    const key = JSON.stringify([contract.facilityReference, direction])
    const group = siteDirections.get(key) ?? []
    group.push(contract)
    siteDirections.set(key, group)
  }
  for (const group of siteDirections.values()) {
    if (group.length > 1) for (const contract of group) contract.lifecycle = 'unconfirmed'
  }
  return contracts
}
