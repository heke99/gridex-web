import { parseChargingModules } from '@/packages/mobile-foundation/src/mobileConfig'
import { chargingLinkEnabled } from '@/lib/charging/accountLink'
import type { MobileInstallation } from '@/packages/mobile-foundation/src/mobileVersion'

export function mobileChargingAvailable(installation: MobileInstallation | null) {
  if (!installation || !chargingLinkEnabled() || process.env.GRIDEX_MOBILE_CHARGING_ENABLED !== 'true') return false
  const identity = [installation.platform,installation.channel,installation.applicationId,installation.version,installation.build].join('/')
  return process.env.GRIDEX_MOBILE_CHARGING_BUILDS?.split(',').some(entry => entry.trim() === identity) === true
}

export function chargingModules() {
  const planning = process.env.GRIDEX_PLAN_PILOT === 'true'
  let product: unknown
  try { product = JSON.parse(process.env.GRIDEX_MOBILE_PRODUCT_JSON ?? 'null') }
  catch { product = null }
  return {
    version: 1, planning,
    family: planning && process.env.GRIDEX_FAMILY_DEPARTURES === 'true' && process.env.GRIDEX_PLAN_EXCEPTIONS === 'true',
    battery: process.env.GRIDEX_BATTERY_PREVIEW === 'true',
    independent: process.env.GRIDEX_INDEPENDENT_BATTERY === 'true',
    product: parseChargingModules({version:1,product}, Date.now()).product,
  }
}
