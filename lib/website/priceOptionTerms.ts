import type { OpsPublicContract } from '@/lib/ops/client'
import type { PublicContractPriceOption } from '@/lib/website/publicContractContract'

export const PRICE_OPTION_TERMS_UNAVAILABLE = 'Villkoren för prisalternativet kunde inte bekräftas. Kontakta kundservice om du behöver hjälp.'

export type WebsitePriceOptionTerms = {
  binding_months: number
  auto_renew_enabled: boolean
  renewal_term_months: number | null
}

function validMonths(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum
}

export function isWebsitePriceOptionTerms(value: unknown): value is WebsitePriceOptionTerms {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const terms = value as Partial<WebsitePriceOptionTerms>
  return validMonths(terms.binding_months, 0) && typeof terms.auto_renew_enabled === 'boolean' &&
    (terms.renewal_term_months === null || (terms.auto_renew_enabled && validMonths(terms.renewal_term_months, 1)))
}

export function verifiedPriceOptionTerms(
  contract: Pick<OpsPublicContract, 'binding_period_months' | 'automatic_renewal'>,
  option: PublicContractPriceOption,
): WebsitePriceOptionTerms | null {
  const terms = {
    binding_months: option.binding_months,
    auto_renew_enabled: option.auto_renew_enabled,
    renewal_term_months: option.renewal_term_months,
  }
  if (!isWebsitePriceOptionTerms(terms) ||
    (contract.binding_period_months != null && contract.binding_period_months !== terms.binding_months) ||
    (contract.automatic_renewal != null && contract.automatic_renewal !== terms.auto_renew_enabled)) return null
  return terms
}

export function websiteCatalogPriceTerms(contract: OpsPublicContract) {
  const options = contract.price_options ?? []
  if (!options.length) return {
    bindingMonths: contract.binding_period_months ?? null,
    autoRenew: contract.automatic_renewal ?? null,
    varyByOption: false,
    allBlocked: false,
  }

  const terms = options.map(option => verifiedPriceOptionTerms(contract, option))
  const first = terms[0]
  const commonBinding = first && terms.every(item => item?.binding_months === first.binding_months)
  const commonRenewal = first && terms.every(item => item?.auto_renew_enabled === first.auto_renew_enabled)
  const allBlocked = terms.every(item => item === null)
  return {
    bindingMonths: commonBinding ? first.binding_months : null,
    autoRenew: commonRenewal ? first.auto_renew_enabled : null,
    varyByOption: !allBlocked && (!commonBinding || !commonRenewal),
    allBlocked,
  }
}

export function websitePriceOptionTermRows(terms: WebsitePriceOptionTerms) {
  return [
    { label: 'Bindningstid', value: `${terms.binding_months.toLocaleString('sv-SE')} mån` },
    { label: 'Automatisk förlängning', value: terms.auto_renew_enabled ? 'Ja' : 'Nej' },
    ...(terms.renewal_term_months === null ? [] : [
      { label: 'Förlängningsperiod', value: `${terms.renewal_term_months.toLocaleString('sv-SE')} mån` },
    ]),
  ]
}
