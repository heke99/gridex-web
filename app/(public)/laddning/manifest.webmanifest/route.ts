import { chargingPwaEnabled, chargingPwaIcons, chargingPwaScope } from '@/lib/charging/publicPwa'

export const dynamic = 'force-dynamic'

export function GET() {
  const headers = { 'Cache-Control': 'no-store' }
  if (!chargingPwaEnabled()) return new Response(null, { status: 404, headers })

  return Response.json({
    id: chargingPwaScope,
    name: 'Gridex Laddning',
    short_name: 'Gridex Laddning',
    lang: 'sv',
    start_url: chargingPwaScope,
    scope: chargingPwaScope,
    display: 'standalone',
    background_color: '#0f1115',
    theme_color: '#0f1115',
    icons: chargingPwaIcons,
  }, { headers: { ...headers, 'Content-Type': 'application/manifest+json' } })
}
