import { unstable_cache } from 'next/cache.js'
import { supabaseService } from '@/lib/supabase/service'
import { defaultMobileConfig, mobileConfigIsActive, parseMobileConfig, type MobileConfig, type MobileFeature } from '@/packages/mobile-foundation/src/mobileConfig'
import { mobileInstallationHeader, parseMobileInstallation } from '@/packages/mobile-foundation/src/mobileVersion'
import { observeApiOperation } from '@/lib/observability/apiPerformance'
import { mobileUpdateFor } from './releaseManifest'

export const MOBILE_CONFIG_TAG = 'gridex-mobile-config'
export const MOBILE_CONFIG_COLUMNS = 'id,revision,base_revision,effective_at,expires_at,document,reason,created_at,created_by,published_at,published_by,restored_from'

export type MobileConfigRow = {
  id: string
  revision: number | null
  base_revision: number
  effective_at: string
  expires_at: string | null
  document: unknown
  reason: string
  created_at: string
  created_by: string
  published_at: string | null
  published_by: string | null
  restored_from: number | null
}

export function mobileConfigFromRow(row: MobileConfigRow): MobileConfig {
  const parsed = parseMobileConfig({ ...Object(row.document), schemaVersion: 1,
    revision: row.revision ?? row.base_revision, effectiveAt: row.effective_at, expiresAt: row.expires_at })
  if (!parsed) throw new Error('Invalid mobile configuration row')
  return parsed
}

const readEffectiveRevisions = unstable_cache(async () => {
  const { data, error } = await supabaseService.from('web_mobile_config_revisions')
    .select(MOBILE_CONFIG_COLUMNS).not('revision', 'is', null)
    .lte('effective_at', new Date().toISOString()).order('revision', { ascending: false }).limit(20).returns<MobileConfigRow[]>()
  if (error) throw new Error('Mobile configuration storage unavailable')
  return data
}, [MOBILE_CONFIG_TAG, 'revisions'], { tags: [MOBILE_CONFIG_TAG], revalidate: 10 })

/**
 * The newest revision that is still valid applies, otherwise the default configuration.
 * The result keeps the newest revision number, since phones refuse a lower one.
 * A charging pause never ends by expiry: it stays until a new revision is published.
 */
export function currentMobileConfig(rows: readonly MobileConfigRow[], now: number): MobileConfig {
  let head: number | null = null
  let chargingPaused = false
  for (const row of rows) {
    const config = mobileConfigFromRow(row)
    head ??= config.revision
    if (mobileConfigIsActive(config, now)) return { ...config, revision: head, ...(chargingPaused ? { chargingPaused } : {}) }
    chargingPaused ||= config.chargingPaused === true
  }
  return { ...defaultMobileConfig, revision: head ?? 0, ...(chargingPaused ? { chargingPaused } : {}) }
}

export const mobileConfigManaged = () => process.env.GRIDEX_MOBILE_CONFIG_ENABLED === 'true'

export async function activeMobileConfig(): Promise<MobileConfig> {
  if (!mobileConfigManaged()) return defaultMobileConfig
  return currentMobileConfig(await readEffectiveRevisions(), Date.now())
}

export async function readMobileAccessPolicy(installation: ReturnType<typeof parseMobileInstallation>) {
  let config: MobileConfig
  try {
    config = await activeMobileConfig()
  } catch {
    return Response.json({ code: 'app_config_unavailable', error: 'Appens driftstatus kan inte verifieras just nu.' },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
  }
  const update = mobileUpdateFor(installation, config.versionPolicies, config.expiresAt)
  if (update?.status === 'required') return Response.json({ code: 'app_update_required', error: 'Uppdatera Gridex-appen för att fortsätta.',
    revision: config.revision, update }, { status: 426, headers: { 'Cache-Control': 'private, no-store' } })
  return { config }
}

export function withMobileFeature(feature: MobileFeature | undefined, handle: (request: Request) => Promise<Response>) {
  async function handleFeature(request: Request, installation: ReturnType<typeof parseMobileInstallation>): Promise<Response> {
    if (feature && process.env.GRIDEX_MOBILE_API_ENABLED === 'true' && process.env.GRIDEX_MOBILE_CONFIG_ENABLED === 'true') {
      const policy = await readMobileAccessPolicy(installation)
      if (policy instanceof Response) return policy
      const { config } = policy
      if (config.features[feature] !== 'available') {
        const maintenance = config.features[feature] === 'maintenance'
        return Response.json({ code: maintenance ? 'app_feature_maintenance' : 'app_feature_disabled',
          error: 'Funktionen är tillfälligt otillgänglig i appen.', feature, revision: config.revision },
        { status: maintenance ? 503 : 403, headers: { 'Cache-Control': 'private, no-store' } })
      }
    }
    return handle(request)
  }
  return (request: Request): Promise<Response> => {
    const installation = parseMobileInstallation(request.headers.get(mobileInstallationHeader))
    return feature ? observeApiOperation(`mobile_${feature}`, () => handleFeature(request, installation), installation?.version)
      : handleFeature(request, installation)
  }
}
