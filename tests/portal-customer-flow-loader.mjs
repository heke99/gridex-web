import { resolve as web, load } from './customer-journey-loader.mjs'
import { resolve as mobile } from './mobile-read-loader.mjs'
export { load }

const port = text => ({ url: 'data:text/javascript,' + encodeURIComponent(text), shortCircuit: true })

// Keep the real web session, route, support client, mobile runtime and UI projections.
// Only the identity provider, storage and traffic to OPS are local fixtures.
export async function resolve(name, context, next) {
  if (name === '@supabase/supabase-js' || name === 'next/cache.js' ||
      (name === '@/lib/ops/client' && context.parentURL?.includes('/lib/mobile/'))) {
    return mobile(name, context, next)
  }
  if (name === '@/lib/ops/client/customerSupport') {
    return { url: new URL('../lib/ops/client/customerSupport.ts', import.meta.url).href, shortCircuit: true }
  }
  if (name === './portal' && context.parentURL?.endsWith('/lib/ops/client/customerSupport.ts')) {
    return port(`
      export const opsCustomerFetch = (...args) => globalThis.__customerJourney.scoped(...args)
      export const opsCustomerFetchResponse = async () => { throw Error('Unexpected attachment read') }
    `)
  }
  if (name === '@/lib/ops/client') return port(`
    export const fetchOpsCustomerPortalBundle = (...args) => globalThis.__customerJourney.bundle(...args)
    export const fetchOpsCustomerResource = (...args) => globalThis.__customerJourney.resource(...args)
    export const submitOpsCustomerMoveOut = (...args) => globalThis.__customerJourney.move(...args)
    export const markOpsCustomerNotificationsRead = async () => { throw Error('Unexpected notification') }
  `)
  if (name === '@/lib/customerPortal/onboardingResume') {
    return port('export const resumePortalOnboardingForConfirmedUserSafely = async () => ({ blocked: 0 })')
  }
  if (name === '@/lib/security/rateLimit') return port('export const checkRateLimit = async () => ({ allowed: true })')
  return web(name, context, next)
}
