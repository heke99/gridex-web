import type { OpsPublicContract } from '@/lib/ops/client'
import type { PublicContractPriceOption } from '@/lib/website/publicContractContract'

export const PRICE_OPTION_TERMS_UNAVAILABLE = 'Villkoren för prisalternativet kunde inte bekräftas. Kontakta kundservice om du behöver hjälp.'

export type WebsitePriceOptionTerms = {
  binding_months: number
  notice_days?: number
  notice_months?: number
  auto_renew_enabled: boolean
  renewal_term_months: number | null
}

function validMonths(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum
}

export function isWebsitePriceOptionTerms(value: unknown): value is WebsitePriceOptionTerms {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const terms = value as Partial<WebsitePriceOptionTerms>
  if (terms.notice_days !== undefined && (!validMonths(terms.notice_days, 1) || terms.notice_days > 365 || terms.notice_months !== undefined)) return false
  if (terms.notice_months !== undefined && !validMonths(terms.notice_months, 0)) return false
  return validMonths(terms.binding_months, 0) && typeof terms.auto_renew_enabled === 'boolean' &&
    (terms.renewal_term_months === null || (terms.auto_renew_enabled && validMonths(terms.renewal_term_months, 1)))
}

export function verifiedPriceOptionTerms(
  contract: Pick<OpsPublicContract, 'binding_period_months' | 'automatic_renewal' | 'notice_period_days' | 'price_options'>,
  option: PublicContractPriceOption,
): WebsitePriceOptionTerms | null {
  const terms = {
    binding_months: option.binding_months,
    ...(option.notice_days != null ? { notice_days: option.notice_days }
      : contract.price_options?.some(item => item.notice_days != null || item.notice_months !== option.notice_months) && option.notice_months != null ? { notice_months: option.notice_months } : {}),
    auto_renew_enabled: option.auto_renew_enabled,
    renewal_term_months: option.renewal_term_months,
  }
  if ((option.notice_days != null && option.notice_months !== 0) ||
    !isWebsitePriceOptionTerms(terms) ||
    (contract.binding_period_months != null && contract.binding_period_months !== terms.binding_months) ||
    (contract.notice_period_days != null && contract.notice_period_days !== option.notice_days) ||
    (contract.automatic_renewal != null && contract.automatic_renewal !== terms.auto_renew_enabled)) return null
  return terms
}

export const QUOTE_NOTICE_MISSING = 'Priset behöver räknas om så att rätt uppsägningstid visas. Gå tillbaka till prissteget och hämta ett nytt pris.'

/** A saved quote without a notice period cannot prove acceptance of a notice period in days. */
export function quoteLacksNoticeDays(
  contract: Pick<OpsPublicContract, 'notice_period_days' | 'price_options'>,
  quote: { price_option_reference?: string | null; price_option_terms?: WebsitePriceOptionTerms },
): boolean {
  const option = contract.price_options?.find(item => item.price_option_reference === quote.price_option_reference)
  return (contract.notice_period_days ?? option?.notice_days) != null &&
    quote.price_option_terms?.notice_days == null && quote.price_option_terms?.notice_months == null
}

export function websiteCatalogPriceTerms(contract: OpsPublicContract) {
  const options = contract.price_options ?? []
  if (!options.length) return {
    bindingMonths: contract.binding_period_months ?? null,
    noticeDays: contract.notice_period_days ?? null,
    noticeMonths: contract.notice_period_days ? null : contract.notice_period_months ?? null,
    autoRenew: contract.automatic_renewal ?? null,
    varyByOption: false,
    allBlocked: false,
  }

  const terms = options.map(option => verifiedPriceOptionTerms(contract, option))
  const first = terms[0]
  const commonBinding = first && terms.every(item => item?.binding_months === first.binding_months)
  const commonNotice = first && options.every(option =>
    option.notice_days === options[0].notice_days && option.notice_months === options[0].notice_months)
  const commonRenewal = first && terms.every(item => item?.auto_renew_enabled === first.auto_renew_enabled)
  const allBlocked = terms.every(item => item === null)
  return {
    bindingMonths: commonBinding ? first.binding_months : null,
    noticeDays: commonNotice ? options[0].notice_days ?? null : null,
    noticeMonths: commonNotice && !options[0].notice_days ? options[0].notice_months : null,
    autoRenew: commonRenewal ? first.auto_renew_enabled : null,
    varyByOption: !allBlocked && (!commonBinding || !commonRenewal || !commonNotice),
    allBlocked,
  }
}

export function websitePriceOptionTermRows(terms: WebsitePriceOptionTerms) {
  return [
    { label: 'Bindningstid', value: `${terms.binding_months.toLocaleString('sv-SE')} mån` },
    ...(terms.notice_days == null ? [] : [
      { label: 'Uppsägningstid', value: `${terms.notice_days} ${terms.notice_days === 1 ? 'dag' : 'dagar'}` },
    ]),
    ...(terms.notice_months == null ? [] : [{ label: 'Uppsägningstid', value: `${terms.notice_months} mån` }]),
    { label: 'Automatisk förlängning', value: terms.auto_renew_enabled ? 'Ja' : 'Nej' },
    ...(terms.renewal_term_months === null ? [] : [
      { label: 'Förlängningsperiod', value: `${terms.renewal_term_months.toLocaleString('sv-SE')} mån` },
    ]),
  ]
}
