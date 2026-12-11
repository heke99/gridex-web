import { gridexChargingDisplayText, loadPublicChargingOffers } from './publicOffers'
import { configuredPublicChargingPortalOrigin, gridexPublicChargingPortalOrigin } from './publicPortal.mjs'

export const partnerCatalogueUrl = 'https://gridex.se/api/v1/partners/gridex/offers'

export async function loadGridexPartnerCatalogue() {
  if (configuredPublicChargingPortalOrigin() !== gridexPublicChargingPortalOrigin) return null
  const catalogue = await loadPublicChargingOffers()
  if (!catalogue) return null

  const offers = []
  for (const offer of catalogue.offers) {
    if (!offer.binding || !offer.priceCondition || /\bflexexa\.com\b/i.test(offer.priceCondition)
      || new URL(offer.termsUrl).origin !== gridexPublicChargingPortalOrigin) return null

    offers.push({
      id: offer.id === 'flexexa' ? 'laddabonnemang' : 'el-och-laddning',
      name: offer.name,
      amount_minor: offer.amountMinor,
      currency: 'SEK',
      interval: 'month',
      vat_included: true,
      price_condition: gridexChargingDisplayText(offer.priceCondition),
      availability_reason: offer.availabilityReason && (/\bflexexa\.com\b/i.test(offer.availabilityReason)
        ? 'Kontakta Gridex för aktuellt köpläge.' : gridexChargingDisplayText(offer.availabilityReason)),
      purchase_available: offer.purchaseAvailable,
      initial_binding_months: offer.binding.initial,
      renewal_months: offer.binding.renewal,
      renewal_binding_months: offer.binding.renewal,
      notice_months: offer.binding.notice,
      calendar_timezone: 'Europe/Stockholm',
      terms_version: offer.termsVersion,
      terms_url: offer.termsUrl,
      url: offer.destination,
    })
  }

  return {
    version: catalogue.version.replace(/^flexexa-/, 'gridex-'),
    partner_code: 'gridex',
    integration_status: 'public_handoff_only',
    customer_data_shared: false,
    attribution: 'Kampanjkälla. Kundportalen verifierar identitet, rabatträtt och avtal.',
    landing_url: 'https://gridex.se/partner/gridex',
    energy_wizard_url: 'https://gridex.se/energiguide?partner=gridex',
    offers,
  }
}
