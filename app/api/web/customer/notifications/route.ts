import { customerResourceResponse } from '@/lib/customerPortal/resourceRoute'
import { readInvoiceCursor } from '@/lib/customerPortal/invoicePagination'
import { validationError } from '@/lib/customerPortal/apiErrors'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  if ([...query.keys()].some(key => key !== 'cursor')) return validationError('Ogiltiga meddelandeparametrar.')
  let cursor: string | null
  try { cursor = readInvoiceCursor(query.getAll('cursor')) }
  catch { return validationError('Ogiltig sidmarkör.', 'cursor') }
  return customerResourceResponse('notifications', undefined, cursor)
}
