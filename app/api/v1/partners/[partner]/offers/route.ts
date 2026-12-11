import { loadGridexPartnerCatalogue } from '@/lib/charging/partnerCatalogue'

export async function GET(_request: Request, { params }: { params: Promise<{ partner: string }> }) {
  const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }
  if ((await params).partner !== 'gridex') {
    return Response.json({ error: 'PARTNER_NOT_FOUND' }, { status: 404, headers })
  }

  const catalogue = await loadGridexPartnerCatalogue()
  if (!catalogue) {
    return Response.json({ error: 'OFFER_CATALOG_UNAVAILABLE' }, { status: 503, headers })
  }

  return Response.json(catalogue, { headers: { ...headers, 'Cache-Control': 'public, max-age=60, s-maxage=60' } })
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      Allow: 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cache-Control': 'no-store',
    },
  })
}
