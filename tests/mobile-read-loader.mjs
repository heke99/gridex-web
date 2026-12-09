import { stat } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const source = code => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
export async function resolve(specifier, context, next) {
  if (specifier === 'next/cache.js' && context.parentURL?.endsWith('/configRuntime.ts')) {
    return source('export const unstable_cache = (read) => read;');
  }
  if (specifier === '@supabase/supabase-js') return source('export const createClient = (...args) => globalThis.__mobileReadFixture.createClient(...args); export const isAuthRetryableFetchError = error => error?.name === "AuthRetryableFetchError";');
  if (specifier === '@/lib/customerPortal/profileChange') return source('export const submitCustomerProfileChange = async input => ({ result: await globalThis.__mobileReadFixture.profileUpdate(input), projectionPending: globalThis.__mobileReadFixture.profileProjectionPending === true });');
  if (specifier === '@/lib/customerPortal/service' && context.parentURL?.endsWith('/app/api/web/customer/consumption/route.ts')) return source(`
    export class CustomerPortalAccessError extends Error {};
    export const getPortalSession=async signal=>{
      signal.throwIfAborted(); const user=globalThis.__mobileReadFixture.webUser;
      if(!user)throw new CustomerPortalAccessError(); return {user,supabase:{}};
    };
    export const getOpsPortalIdentityForUser=async (_supabase,user)=>({userId:user.id, customerNumber:user.customerNumber});`);
  if (specifier === '@/lib/ops/client') return source('export const opsCustomerFetch=(...a)=>globalThis.__mobileReadFixture.scoped(...a); export const fetchOpsCustomerResource = (...args) => globalThis.__mobileReadFixture.resource(...args); export const submitOpsCustomerProfileUpdate=(...args)=>globalThis.__mobileReadFixture.profileUpdate(...args); export const markOpsCustomerNotificationsRead=(...args)=>globalThis.__mobileReadFixture.readNotification(...args);');
  if (specifier === '@/lib/ops/client/customerSupport') return source('export const createOpsCustomerSupportCase = (...a) => globalThis.__mobileReadFixture.createCase(...a); export const sendOpsCustomerSupportMessage = (...a) => globalThis.__mobileReadFixture.reply(...a); export const listOpsCustomerSupportCases = (...args) => globalThis.__mobileReadFixture.cases(...args); export const fetchOpsCustomerSupportCase = (...args) => globalThis.__mobileReadFixture.caseDetail(...args); export const listOpsCustomerSupportMessages = (...args) => globalThis.__mobileReadFixture.messages(...args);');
  if (specifier.startsWith('@/')) return { url: new URL(/\.[a-z]+$/i.test(specifier) ? specifier.slice(2) : `${specifier.slice(2)}.ts`, root).href, shortCircuit: true };
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[a-z]+$/i.test(specifier)) {
    const url = new URL(`${specifier}.ts`, context.parentURL); try { await stat(url); return { url: url.href, shortCircuit: true }; } catch { /* default resolver */ }
  }
  return next(specifier, context);
}
