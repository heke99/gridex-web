import { getCanonicalCustomerResource } from '@/lib/customerPortal/service'
import { customerApiErrorResponse, validationError } from '@/lib/customerPortal/apiErrors'
import { readInvoiceCursor } from '@/lib/customerPortal/invoicePagination'
import type { OpsCustomerReadResource } from '@/lib/ops/client'
import { privateJsonResponse } from '@/lib/api/webBoundary'

const FALLBACK_MESSAGES: Readonly<Record<OpsCustomerReadResource, string>> = {
  me: 'Kundprofilen kunde inte hämtas just nu.',
  contracts: 'Avtalen kunde inte hämtas just nu.',
  sites: 'Anläggningarna kunde inte hämtas just nu.',
  invoices: 'Fakturorna kunde inte hämtas just nu.',
  documents: 'Dokumenten kunde inte hämtas just nu.',
  'legal-acceptances': 'Godkännandena kunde inte hämtas just nu.',
  'powers-of-attorney': 'Fullmakterna kunde inte hämtas just nu.',
  events: 'Händelserna kunde inte hämtas just nu.',
  'metering-values': 'Mätvärdena kunde inte hämtas just nu.',
  notifications: 'Notiserna kunde inte hämtas just nu.',
}

export async function customerResourceResponse(
  resource: OpsCustomerReadResource,
  opaqueId?: string | null,
  listQuery?: string | URLSearchParams | null,
) {
  try {
    const response = await getCanonicalCustomerResource(resource, opaqueId, listQuery)
    return privateJsonResponse(response)
  } catch (error) {
    return customerApiErrorResponse(error, {
      logLabel: opaqueId ? `${resource} detail` : resource,
      fallbackMessage: FALLBACK_MESSAGES[resource],
    })
  }
}

export function customerResourceResponseForPage(
  request: Request,
  resource: 'sites' | 'legal-acceptances' | 'powers-of-attorney' | 'contracts' | 'events',
) {
  const query = new URL(request.url).searchParams
  const supportsLimit = resource !== 'sites'
  if ([...query.keys()].some(key => key !== 'cursor' && !(supportsLimit && key === 'limit'))) {
    return validationError('Ogiltiga sidparametrar.')
  }
  let cursor: string | null
  try { cursor = readInvoiceCursor(query.getAll('cursor')) }
  catch { return validationError('Ogiltig sidmarkör.', 'cursor') }

  const limits = query.getAll('limit')
  if (limits.length > 1 || (limits[0] !== undefined && !/^(?:[1-9]\d?|100)$/.test(limits[0]))) {
    return validationError('Sidstorleken måste vara ett heltal mellan 1 och 100.', 'limit')
  }
  return customerResourceResponse(resource, undefined, supportsLimit && query.size > 0 ? query : cursor)
}
