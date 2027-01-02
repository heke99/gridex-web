import { resolve as web, load } from './customer-journey-loader.mjs'
export { load }

export async function resolve(name, context, next) {
  if (name === 'next/dynamic' || name === 'next/headers') return next(name + '.js', context)
  if (name === '@/lib/ops/client' || name === '@/lib/website/publicContractFeed') {
    // The page can read a synthetic catalogue but cannot contact Ops.
    const source = `
      export const getOpsClientStatus = () => ({configured:true,liveSignupEnabled:true})
      export const loadWebsitePublicContractFeed = async () => ({ contracts:[globalThis.__moveOffer], snapshot:{stale:false} })
      const fail = () => { throw Error('Unexpected Ops call') }
      export { fail as buildOpsCustomerApplicationPayload, fail as createExternalApplicationId, fail as createExternalCustomerId,
        fail as fetchOpsPublicContractsSnapshot, fail as hashIp, fail as isOpsError, fail as isTransientOpsError,
        fail as submitOpsCustomerApplication, fail as assertAcceptedApplication, fail as logWebsitePublicContractFeedError,
        fail as submitOpsCustomerPortalSync, fail as fetchOpsWebsiteEnergyArea, fail as OpsError, fail as validateOpsWebsiteQuote, fail as fetchOpsWebsiteLegalBundle }
    `
    return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
  }
  return web(name, context, next)
}
