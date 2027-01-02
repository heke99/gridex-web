import { submitMoveOutAttempt } from '@/lib/customerPortal/moveOutAttempt'
import { fetchOpsCustomerPortalBundle, fetchOpsPublicContractsSnapshot, getOpsClientStatus } from '@/lib/ops/client'
import { buildPublicContractDisplay } from '@/lib/website/publicContractDisplay'
import { withMobileFeature } from './configRuntime'
import { mobileMove } from './customerMoves'
import { authenticateMobile, mobileIdentity } from './customerRuntime'

export function customerMoveRoute(kind: 'move-in' | 'move-out') {
  return withMobileFeature(kind === 'move-in' ? 'contracts' : 'sites', mobileMove(kind, {
    enabled: () => process.env.GRIDEX_MOBILE_API_ENABLED === 'true',
    authenticate: authenticateMobile,
    identity: mobileIdentity,
    bundle: fetchOpsCustomerPortalBundle,
    submit: submitMoveOutAttempt,
    async available(signal) {
      const status = getOpsClientStatus()
      if (!status.configured || !status.liveSignupEnabled) return false
      const feed = await fetchOpsPublicContractsSnapshot(null, { allowStaleFallback: false, signal })
      return !feed.stale && feed.contracts.some(offer => buildPublicContractDisplay(offer).onlineReady)
    },
  }))
}
