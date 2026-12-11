import { configuredPublicChargingPortalOrigin, publicChargingPortalOrigins } from './publicPortal.mjs'

const catalogUrl = 'https://www.flexexa.com/api/v1/partners/gridex/offers'

function isPublishedPortalUrl(value: unknown, path: string): value is string {
  return publicChargingPortalOrigins.some(origin => value === origin + path)
}

const offerDetails = [
  {
    id: 'flexexa',
    name: 'Gridex Laddabonnemang',
    path: '/elbilsabonnemang/flexexa/orderoversikt',
  },
  {
    id: 'flexexa-gridex',
    name: 'Gridex El + Laddning',
    path: '/elbilsabonnemang/flexexa-gridex',
  },
] as const

export function parsePublicChargingOffers(payload: unknown) {
  if (typeof payload !== 'object' || payload === null) return null
  const { version, partner_code, offers } = payload as Record<string, unknown>
  if (typeof version !== 'string' || !/^flexexa-partner-offers-\d{4}-\d{2}-\d{2}-v[1-9]\d*$/.test(version)
    || partner_code !== 'gridex' || !Array.isArray(offers)) return null

  const result = []
  for (const details of offerDetails) {
    const matches = offers.filter((offer) => offer?.id === details.id)
    if (matches.length !== 1) return null

    const offer = matches[0]
    const destination: unknown = offer.url
    const termsUrl: unknown = offer.terms_url
    if (offer.currency !== 'SEK' || offer.interval !== 'month' || offer.vat_included !== true
      || !Number.isSafeInteger(offer.amount_minor) || offer.amount_minor <= 0
      || typeof offer.purchase_available !== 'boolean'
      || (!offer.purchase_available && (typeof offer.availability_reason !== 'string' || !offer.availability_reason.trim()))
      || typeof offer.terms_version !== 'string' || !/^privat-\d{4}-\d{2}-\d{2}-v[1-9]\d*$/.test(offer.terms_version)
      || !isPublishedPortalUrl(termsUrl, '/terms/' + offer.terms_version + '.pdf')
      || !isPublishedPortalUrl(destination, details.path + '?partner=gridex')) return null

    const [initial, renewal, notice] = [offer.initial_binding_months, offer.renewal_binding_months, offer.notice_months]
    const hasBinding = [initial, renewal, notice].every(months => Number.isSafeInteger(months) && months > 0)
      && Number.isSafeInteger(offer.amount_minor * initial)
    result.push({
      id: details.id,
      name: details.name,
      amountMinor: offer.amount_minor as number,
      purchaseAvailable: offer.purchase_available as boolean,
      availabilityReason: offer.purchase_available ? null : offer.availability_reason as string,
      termsVersion: offer.terms_version as string,
      termsUrl,
      binding: hasBinding ? { initial:initial as number, renewal:renewal as number, notice:notice as number } : null,
      destination,
    })
  }
  return { version, offers: result }
}

export async function loadPublicChargingOffers() {
  try {
    const response = await fetch(catalogUrl, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    })
    const catalog = response.ok ? parsePublicChargingOffers(await response.json()) : null
    const origin = configuredPublicChargingPortalOrigin()
    if (!catalog || !origin) return catalog
    return { ...catalog, offers: catalog.offers.map(offer => {
      const {pathname,search} = new URL(offer.destination)
      return {...offer, destination:origin + pathname + search}
    }) }
  } catch {
    return null
  }
}

const priceFormatter = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 })
export const formatChargingPrice = (amountMinor: number) => priceFormatter.format(amountMinor / 100)
