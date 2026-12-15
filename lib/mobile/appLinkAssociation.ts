import { chargingAppLinkOrigin, chargingAppLinkSections, customerAppLinkOrigin, customerAppLinkPrefix, customerAppLinkSections } from '@/packages/mobile-foundation/src/customerAppLink'

export function mobileAssociation(request: Request, platform: 'ios' | 'android') {
  const origin = customerAppLinkOrigin(process.env.GRIDEX_APP_LINK_ORIGIN)
  const chargingOrigin = chargingAppLinkOrigin(process.env.GRIDEX_CHARGING_APP_LINK_ORIGIN, origin)
  const headers = { 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' }
  const host = (request.headers.get('host') ?? new URL(request.url).host).toLowerCase().replace(/:443$/, '')
  const chargingHost = chargingOrigin && new URL(chargingOrigin).host === host
  if (!chargingHost && (!origin || new URL(origin).host !== host)) return new Response(null, { status: 404, headers })
  if (platform === 'ios') {
    const appId = process.env.GRIDEX_IOS_ASSOCIATED_APP_ID
    if (!appId || !/^[A-Z0-9]{10}\.[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/.test(appId)) return new Response(null, { status: 404, headers })
    const sections = chargingHost ? chargingAppLinkSections : customerAppLinkSections
    const paths = sections.map(section => `${customerAppLinkPrefix}/${section}/*`)
    if (!chargingHost) paths.push(`${customerAppLinkPrefix}/inkorg`)
    return Response.json({ applinks: { apps: [], details: [{ appID: appId, paths }] } }, { headers })
  }
  const packageName = process.env.GRIDEX_ANDROID_APPLICATION_ID
  const fingerprints = process.env.GRIDEX_ANDROID_APP_LINK_SHA256?.split(',').map(part => part.trim().toUpperCase()) ?? []
  if (!packageName || !/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(packageName) || fingerprints.length === 0 ||
    !fingerprints.every(fingerprint => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint))) return new Response(null, { status: 404, headers })
  return Response.json([{ relation: ['delegate_permission/common.handle_all_urls'], target: {
    namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: [...new Set(fingerprints)],
  } }], { headers })
}
