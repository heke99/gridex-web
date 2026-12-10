import { chargingLinkEnabled } from '@/lib/charging/accountLink'
import type { MobileInstallation } from '@/packages/mobile-foundation/src/mobileVersion'

export function mobileChargingAvailable(installation: MobileInstallation | null) {
  if (!installation || !chargingLinkEnabled() || process.env.GRIDEX_MOBILE_CHARGING_ENABLED !== 'true') return false
  const identity = [installation.platform,installation.channel,installation.applicationId,installation.version,installation.build].join('/')
  return process.env.GRIDEX_MOBILE_CHARGING_BUILDS?.split(',').some(entry => entry.trim() === identity) === true
}
