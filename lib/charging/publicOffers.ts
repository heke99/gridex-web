import { chargingPartnerOfferPaths, configuredPublicChargingPortalOrigin, gridexPublicChargingPortalOrigin, publicChargingPortalOrigins } from './publicPortal.mjs'

const catalogUrl = 'https://www.flexexa.com/api/v1/partners/gridex/offers'
const termsOnGridexPortal = new Set(['privat-2026-11-13-v5', 'privat-2026-12-11-v6'])

function isPublishedPortalUrl(value: unknown, path: string): value is string {
  return publicChargingPortalOrigins.some(origin => value === origin + path)
}

const offerDetails = [
  {
    id: 'flexexa',
    name: 'Gridex Laddabonnemang',
    legacyPath: '/elbilsabonnemang/flexexa/orderoversikt',
    path: chargingPartnerOfferPaths.standalone,
  },
  {
    id: 'flexexa-gridex',
    name: 'Gridex El + Laddning',
    legacyPath: '/elbilsabonnemang/flexexa-gridex',
    path: chargingPartnerOfferPaths.combined,
  },
] as const

export function parsePublicChargingOffers(payload: unknown, portalOrigin?: typeof publicChargingPortalOrigins[number]) {
  if (typeof payload !== 'object' || payload === null) return null
  const { version, partner_code, offers } = payload as Record<string, unknown>
  if (typeof version !== 'string' || !/^flexexa-partner-offers-\d{4}-\d{2}-\d{2}-v[1-9]\d*$/.test(version)
    || partner_code !== 'gridex' || !Array.isArray(offers)) return null

  const result = []
  const gridexPortal = portalOrigin === gridexPublicChargingPortalOrigin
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
      || !(isPublishedPortalUrl(destination, details.legacyPath + '?partner=gridex')
        || destination === `${gridexPublicChargingPortalOrigin}${details.path}?partner=gridex`)) return null

    const [initial, renewal, notice] = [offer.initial_binding_months, offer.renewal_binding_months, offer.notice_months]
    const hasBinding = [initial, renewal, notice].every(months => Number.isSafeInteger(months) && months > 0)
      && Number.isSafeInteger(offer.amount_minor * initial)
    result.push({
      id: details.id,
      name: details.name,
      amountMinor: offer.amount_minor as number,
      priceCondition: typeof offer.price_condition === 'string' ? offer.price_condition.trim() : null,
      purchaseAvailable: offer.purchase_available as boolean,
      availabilityReason: offer.purchase_available ? null : offer.availability_reason as string,
      termsVersion: offer.terms_version as string,
      termsUrl: gridexPortal && termsOnGridexPortal.has(offer.terms_version)
        ? `${portalOrigin}/terms/${offer.terms_version}.pdf`
        : termsUrl,
      binding: hasBinding ? { initial:initial as number, renewal:renewal as number, notice:notice as number } : null,
      destination: portalOrigin ? `${portalOrigin}${gridexPortal ? details.path : details.legacyPath}?partner=gridex` : destination as string,
    })
  }
  const [ordinary, combined] = result
  if (ordinary.amountMinor <= combined.amountMinor) return null
  return { version, offers: result }
}

export async function loadPublicChargingOffers() {
  try {
    const response = await fetch(catalogUrl, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    })
    return response.ok ? parsePublicChargingOffers(await response.json(), configuredPublicChargingPortalOrigin()) : null
  } catch {
    return null
  }
}

export async function loadGridexPublicChargingOffers() {
  const portalReady = configuredPublicChargingPortalOrigin() === gridexPublicChargingPortalOrigin
  const catalogue = await loadPublicChargingOffers()
  if (!catalogue || portalReady) return catalogue

  if (catalogue.offers.some(offer => offer.purchaseAvailable
    || new URL(offer.termsUrl).origin !== gridexPublicChargingPortalOrigin)) return null

  const termsUrls = new Set(catalogue.offers.map(offer => offer.termsUrl))
  try {
    const documents = await Promise.all([...termsUrls].map(url => fetch(url, {
      method: 'HEAD',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    })))
    if (documents.some(document => document.status !== 200
      || document.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/pdf')) return null
  } catch {
    return null
  }

  return {
    ...catalogue,
    offers: catalogue.offers.map(offer => {
      const path = offer.id === 'flexexa' ? chargingPartnerOfferPaths.standalone : chargingPartnerOfferPaths.combined
      return { ...offer, destination: `${gridexPublicChargingPortalOrigin}${path}?partner=gridex` }
    }),
  }
}

const priceFormatter = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 })
export const formatChargingPrice = (amountMinor: number) => priceFormatter.format(amountMinor / 100)
export const gridexChargingDisplayText = (value: string) => value.replace(/\bFlexexas?\b/gi, 'Gridex')
