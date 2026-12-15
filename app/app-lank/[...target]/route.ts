import { chargingAppLinkOrigin, customerAppLinkOrigin, customerAppLinkPath, customerAppTarget, customerAppWebPath, isChargingAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'

export async function GET(request: Request, { params }: { params: Promise<{ target: string[] }> }) {
  const [section, reference, ...extra] = (await params).target
  const url = new URL(request.url)
  const target = !extra.length && !url.search ? customerAppTarget(section, reference) : null
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }
  if (!target || url.pathname !== customerAppLinkPath(target)) return new Response('Länken kunde inte öppnas.', { status: 404, headers })
  let location = customerAppWebPath(target)
  if (isChargingAppTarget(target)) {
    const chargingOrigin = chargingAppLinkOrigin(process.env.GRIDEX_CHARGING_APP_LINK_ORIGIN,
      customerAppLinkOrigin(process.env.GRIDEX_APP_LINK_ORIGIN))
    const webOrigin = customerAppLinkOrigin(process.env.GRIDEX_CHARGING_WEB_ORIGIN ?? 'https://gridex.se')
    const host = (request.headers.get('host') ?? url.host).toLowerCase().replace(/:443$/, '')
    if (!chargingOrigin || new URL(chargingOrigin).host !== host || !webOrigin) {
      return new Response('Länken kunde inte öppnas.', { status: 404, headers })
    }
    location = new URL(location, webOrigin).href
  }
  return new Response(null, { status: 307, headers: { ...headers, Location: location } })
}
