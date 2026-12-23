import { formatCustomerDateTime } from './customerDate'
import { isChargingMonth, isChargingOverviewId } from './chargingOverview'

export const chargingInvoiceStatusLabels = {open:'Öppen',paid:'Betald',uncollectible:'Bedömd som ej indrivningsbar'}

type ChargingInvoiceDetails = {
  issuer: 'Trafexa Nordic AB' | 'Gridex El AB'
  invoiceNumber: string
  servicePeriod?: { startsAt: string; endsAt: string; amountMinor: string; discountMinor: string }
  status: keyof typeof chargingInvoiceStatusLabels
}

export type ChargingInvoices = {
  accountId: string | null
  items: (ChargingInvoiceDetails & {subscriptionId: string; month: string})[]
  nextCursor: string | null
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid charging invoice record')
  return value as Record<string, unknown>
}

export function parseChargingInvoiceDetails(invoice: Record<string, unknown>, expectedIssuer: ChargingInvoiceDetails['issuer'] = 'Trafexa Nordic AB'): ChargingInvoiceDetails {
  const {invoiceNumber,status} = invoice
  const issuer = expectedIssuer
  if (invoice.issuer !== issuer || (issuer !== 'Trafexa Nordic AB' && issuer !== 'Gridex El AB') ||
    (status !== 'open' && status !== 'paid' && status !== 'uncollectible') ||
    typeof invoiceNumber !== 'string' || invoiceNumber !== invoiceNumber.trim() || !invoiceNumber || invoiceNumber.length > 100 ||
    /[\u0000-\u001f\u007f]/.test(invoiceNumber)) throw new Error('Invalid charging invoice details')
  if (invoice.servicePeriod === undefined) return {issuer,invoiceNumber,status}
  const {startsAt,endsAt,amountMinor,discountMinor} = record(invoice.servicePeriod)
  if (status !== 'paid' || !isInvoiceInstant(startsAt) || !isInvoiceInstant(endsAt) || startsAt >= endsAt ||
    !minorUnits(amountMinor) || !minorUnits(discountMinor) || Number(amountMinor) <= 0 ||
    Number(discountMinor) > Number(amountMinor)) throw new Error('Invalid invoice service period')
  return {issuer,invoiceNumber,status,servicePeriod:{startsAt,endsAt,amountMinor,discountMinor}}
}

function isInvoiceInstant(value: unknown): value is string {
  return typeof value === 'string' && value.length === 24 && Date.parse(value) > 0 &&
    new Date(value).toISOString() === value
}

function minorUnits(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value))
}

export function chargingServicePeriodLabel({servicePeriod}: ChargingInvoiceDetails, includeDates = true) {
  if (!servicePeriod) return 'Aktuell rabatt är okänd.'
  const {startsAt,endsAt,amountMinor,discountMinor} = servicePeriod
  const currency = new Intl.NumberFormat('sv-SE',{style:'currency',currency:'SEK'})
  const dates = includeDates ? ' ' + formatCustomerDateTime(startsAt) + ' – ' + formatCustomerDateTime(endsAt) : ''
  const discount = Number(discountMinor)
  const amount = currency.format((Number(amountMinor) - discount) / 100)
  const rebate = discount ? ' efter ' + currency.format(discount / 100) + ' i rabatt' : ' utan radrabatt'
  return 'Abonnemangsrad' + dates + ': ' + amount + rebate + '. Uppgiften gäller bara fakturaperioden.'
}

export function isChargingInvoiceCursor(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const [month,subscription,...extra] = value.split('.')
  return extra.length === 0 && isChargingMonth(month) && isChargingOverviewId(subscription) && subscription === subscription.toLowerCase()
}

export function chargingHomeInvoiceHref(account: string, subscription: string, month: string) {
  if (!isChargingOverviewId(account) || !isChargingOverviewId(subscription) || !isChargingMonth(month)) {
    throw new Error('Invalid charging invoice scope')
  }
  return `/mina-sidor/laddning/hemunderlag/${subscription}/${month}/faktura?${new URLSearchParams({account})}`
}

export function parseChargingInvoices(payload: unknown, requestedAccount?: string | null, cursor?: string | null): ChargingInvoices {
  const {accountId,nextCursor,items} = record(payload)
  if ((accountId !== null && !isChargingOverviewId(accountId)) || (requestedAccount && accountId !== requestedAccount) ||
    !Array.isArray(items) || items.length > 4 || (accountId === null && (items.length || nextCursor !== null)) ||
    (nextCursor !== null && (!isChargingInvoiceCursor(nextCursor) || (cursor != null && nextCursor >= cursor)))) {
    throw new Error('Invalid charging invoice page')
  }
  const invoiceNumbers = new Set<string>()
  const references = new Set<string>()
  const invoices = items.map(value => {
    const row = record(value)
    const {subscriptionId,month} = row
    const details = parseChargingInvoiceDetails(row)
    if (!isChargingOverviewId(subscriptionId) || !isChargingMonth(month) ||
      invoiceNumbers.has(details.invoiceNumber) || references.has(subscriptionId+'.'+month)) {
      throw new Error('Invalid charging invoice reference')
    }
    invoiceNumbers.add(details.invoiceNumber)
    references.add(subscriptionId+'.'+month)
    return {...details,subscriptionId,month}
  })
  return {accountId,items:invoices,nextCursor}
}
