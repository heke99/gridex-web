import { resolve as priorResolve, load } from './typescript-alias-loader.mjs'
export { load }
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@supabase/supabase-js') return { shortCircuit: true,
    url: 'data:text/javascript,' + encodeURIComponent('export function createClient(){return globalThis.__auditOutbox.client}') }
  if (specifier === '@/lib/ops/client') {
    const errors = new URL('../lib/ops/errors.ts', import.meta.url).href
    const source = `export { isOpsError } from ${JSON.stringify(errors)};
      export async function sendOpsCustomerEvent(){await globalThis.__auditOutbox.dispatch()}
      export const markOpsCustomerNotificationsRead=sendOpsCustomerEvent;
      export const submitOpsCustomerMoveOut=input=>globalThis.__auditOutbox.submitMoveOut ? globalThis.__auditOutbox.submitMoveOut(input) : sendOpsCustomerEvent();
      export const fetchOpsCustomerPortalBundle=identity=>globalThis.__auditOutbox.portalBundle(identity);
      export const submitOpsCustomerPortalSync=sendOpsCustomerEvent;
      export const submitOpsCustomerProfileUpdate=input=>globalThis.__auditOutbox.submitProfile ? globalThis.__auditOutbox.submitProfile(input) : sendOpsCustomerEvent();
      export const fetchOpsCustomerResource=(...args)=>globalThis.__auditOutbox.readProfile(...args);
      export const submitOpsCustomerSync=sendOpsCustomerEvent;`
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
  }
  const moveOutRoute = context.parentURL?.endsWith('/app/api/web/customer/move-out/route.ts')
  if (moveOutRoute && specifier === '@/lib/supabase/server') return { shortCircuit: true,
    url: 'data:text/javascript,' + encodeURIComponent('export const createSupabaseServerActionClient=async()=>({auth:{getUser:async()=>({data:{user: globalThis.__auditOutbox.user}})}})') }
  if ((moveOutRoute || context.parentURL?.endsWith('/lib/customerPortal/apiErrors.ts')) && specifier === '@/lib/customerPortal/service') return { shortCircuit: true,
    url: 'data:text/javascript,' + encodeURIComponent('export class CustomerPortalAccessError extends Error{}; export const getOpsPortalIdentityForUser=async()=>globalThis.__auditOutbox.identity') }
  return priorResolve(specifier, context, nextResolve)
}
