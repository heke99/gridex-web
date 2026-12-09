import { resolve as resolveMobile } from './mobile-read-loader.mjs';

const mockModule = code => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });

export async function resolve(specifier, context, next) {
  if (specifier === '@/lib/admin/guards') return mockModule('export const requireAdminAccess = async () => globalThis.__customerMessagesFixture.admin;');
  if (specifier === '@/lib/supabase/server') return mockModule(`
    export const createSupabaseServerClient = async () => globalThis.__customerMessagesFixture.webClient();
    export const getVerifiedServerUser = client => client.auth.getUser();
  `);
  if (specifier === 'next/navigation') return mockModule("export const redirect = path => { throw new Error('REDIRECT:' + path) };");
  if (specifier === 'next/cache') return mockModule('export const revalidatePath = () => {};');
  if (specifier === 'next/server') return next('next/server.js', context);
  if (specifier === '@/lib/ops/client' && context.parentURL?.endsWith('/customerPortal/service.ts')) return mockModule(`
    export const fetchOpsCustomerPortalBundle = () => { throw Error('Unexpected customer bundle read') };
    export const fetchOpsCustomerResource = (...args) => globalThis.__mobileReadFixture.resource(...args);
    export const markOpsCustomerNotificationsRead = (...args) => globalThis.__mobileReadFixture.readNotification(...args);
  `);
  return resolveMobile(specifier, context, next);
}
