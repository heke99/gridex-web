import { customerApiErrorResponse, validationError } from '@/lib/customerPortal/apiErrors'
import { openPortalDocument } from '@/lib/customerPortal/service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const { reference } = await params
  const query = new URL(request.url).searchParams
  const version = query.get('version')
  const contract = query.get('contract')
  if (!/^[A-Za-z0-9_-]{1,240}$/.test(reference) || query.getAll('version').length > 1 ||
    (version !== null && (!version.trim() || version.length > 240)) || query.getAll('contract').length > 1 ||
    (contract !== null && (version === null || !/^[A-Za-z0-9_-]{1,240}$/.test(contract))) ||
    [...query.keys()].some(key => key !== 'version' && key !== 'contract')) {
    return validationError('Ogiltig dokumentreferens eller version.')
  }

  try {
    const { url } = await openPortalDocument(reference, version ?? undefined, request.signal, contract ?? undefined)
    return new Response(null, {
      status: 302,
      headers: { Location: url, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
    })
  } catch (error) {
    return customerApiErrorResponse(error, { logLabel: 'customer document', fallbackMessage: 'Dokumentet är inte tillgängligt.' })
  }
}
