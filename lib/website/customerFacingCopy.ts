export const CUSTOMER_NETWORK_FEE_NOTICE =
  'Elnätsavgifter och nätägarens avgifter ingår inte.'

export const CUSTOMER_VERIFIED_PRICE_BASIS_LABEL = 'Verifierat prisunderlag'

export const CUSTOMER_CATALOG_PAUSED_NOTICE =
  'Prisberäkning och teckning är tillfälligt pausade medan vi verifierar aktuella elavtal.'

export const CUSTOMER_MARKET_SETTLEMENT_NOTICE =
  'För rörliga och marknadsbaserade avtal är beloppet ovan en beräkning vid teckning. Den faktiska energikostnaden på fakturan beräknas från din uppmätta förbrukning och det prisunderlag som gäller för faktureringsperioden enligt avtalet, plus avtalade påslag och avgifter.'

export const CUSTOMER_PRODUCTION_SETTLEMENT_NOTICE =
  'För rörliga produktionsavtal är beloppet en beräkning vid teckning. Ersättningen följer uppmätt inmatning och villkoren för den aktuella perioden.'

export function isMarketSettledContract(type: string): boolean {
  return type !== 'fixed' && type !== 'monthly_fixed'
}
