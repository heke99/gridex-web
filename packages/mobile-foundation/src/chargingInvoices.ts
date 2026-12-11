import { isChargingMonth, isChargingOverviewId } from './chargingOverview'

export const chargingInvoiceStatusLabels = {open:'Öppen',paid:'Betald',uncollectible:'Bedömd som ej indrivningsbar'}

type ChargingInvoiceDetails = {
  issuer: 'Trafexa Nordic AB'
  invoiceNumber: string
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

export function parseChargingInvoiceDetails(invoice: Record<string, unknown>): ChargingInvoiceDetails {
  const {issuer,invoiceNumber,status} = invoice
  if (issuer !== 'Trafexa Nordic AB' || (status !== 'open' && status !== 'paid' && status !== 'uncollectible') ||
    typeof invoiceNumber !== 'string' || invoiceNumber !== invoiceNumber.trim() || !invoiceNumber || invoiceNumber.length > 100 ||
    /[\u0000-\u001f\u007f]/.test(invoiceNumber)) throw new Error('Invalid charging invoice details')
  return {issuer,invoiceNumber,status}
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
