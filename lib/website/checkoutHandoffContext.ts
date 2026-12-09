import { quoteToWebsitePricingPreview, type WebsitePricingQuote } from '@/lib/website/pricingQuote'
import type { WebsiteCheckoutContext, WebsiteCheckoutIntent } from '@/lib/website/checkoutContextStore'

export function checkoutHandoffContext(
  intent: WebsiteCheckoutIntent,
  quote: WebsitePricingQuote,
  pricingToken: string,
  area: { gridAreaCode: string | null; gridOwnerName: string | null },
  currentResolutionToken: string | null = null,
): WebsiteCheckoutContext {
  return {
    customerType: intent.customerType,
    selectedOffer: intent.selectedOffer,
    pricingPreview: quoteToWebsitePricingPreview(quote, pricingToken),
    quoteContext: {
      postal_code: intent.location.postalCode,
      city: intent.location.city,
      address: intent.location.address,
      resolution_token: intent.resolutionToken,
      current_resolution_token: currentResolutionToken,
      resolution_id: quote.resolution_id,
      price_area_code: quote.price_area_code,
      grid_area_code: area.gridAreaCode,
      grid_owner_name: area.gridOwnerName,
      estimated_monthly_kwh: quote.estimated_monthly_kwh,
      annual_consumption_kwh: quote.annual_consumption_kwh,
      consumption_profile: intent.consumptionProfile,
      price_option_reference: quote.price_option_reference,
      invoice_delivery_method: quote.invoice_delivery_method,
      selected_component_references: quote.selected_component_references,
      site_count: quote.site_count,
      requested_start_mode: quote.requested_start_mode,
      requested_start_date: quote.requested_start_mode === 'specific_date' ? quote.start_date : null,
      quote_attempt_id: quote.quote_attempt_id ?? intent.quoteAttemptId,
    },
  }
}
