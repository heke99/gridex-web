import { createHash } from 'node:crypto'
import { mobileChargingAvailable, chargingModules } from '@/lib/mobile/chargingAvailability'
import { activeMobileConfig, mobileConfigManaged } from '@/lib/mobile/configRuntime'
import { mobileUpdateFor } from '@/lib/mobile/releaseManifest'
import { mobileInstallationHeader, parseMobileInstallation } from '@/packages/mobile-foundation/src/mobileVersion'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const configWithPolicies = await activeMobileConfig()
    // Only an uncached answer may tell a phone to drop its saved revision.
    const managed = mobileConfigManaged()
    const { versionPolicies, ...config } = { ...configWithPolicies, charging: undefined, chargingModules: undefined, ...(managed ? {} : { remoteConfig: 'off' }) }
    const installation = parseMobileInstallation(request.headers.get(mobileInstallationHeader))
    if (installation) {
      const update = mobileUpdateFor(installation, versionPolicies, config.expiresAt)
      return Response.json({ ...config, ...(!config.chargingPaused && mobileChargingAvailable(installation) && update?.status !== 'required' ? {charging:'available',chargingModules:chargingModules()} : {}), update }, { headers: { 'Cache-Control': 'private, no-store', Vary: mobileInstallationHeader } })
    }
    if (!managed) return Response.json(config, { headers: { 'Cache-Control': 'private, no-store', Vary: mobileInstallationHeader } })
    const body = JSON.stringify(config)
    const etag = `"${createHash('sha256').update(body).digest('base64url')}"`
    const maxAge = config.expiresAt === null ? 10 : Math.max(0, Math.min(10, Math.floor((Date.parse(config.expiresAt) - Date.now()) / 1000)))
    const headers = { 'Cache-Control': `public, max-age=0, s-maxage=${maxAge}, must-revalidate`, ETag: etag, Vary: mobileInstallationHeader }
    const matches = request.headers.get('if-none-match')?.split(',').some(value => {
      const tag = value.trim().replace(/^W\//, '')
      return tag === '*' || tag === etag
    })
    return matches ? new Response(null, { status: 304, headers }) : new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } })
  } catch {
    return Response.json({ code: 'app_config_unavailable', error: 'Appens driftstatus kan inte verifieras just nu.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
