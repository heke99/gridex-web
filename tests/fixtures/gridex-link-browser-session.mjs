import { AsyncLocalStorage } from 'node:async_hooks';

const browser = new AsyncLocalStorage();
export const fixtureSessionCookie = 'fixture-web-session';

export function cookieValue(request, name) {
  return request.headers.get('cookie')?.split('; ').find(part => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

export function withBrowserSession(request, sessions, run) {
  return browser.run({ request, sessions }, run);
}

export class CustomerPortalAccessError extends Error {}

export async function getPortalSession() {
  const { request, sessions } = browser.getStore();
  const session = sessions.get(cookieValue(request, fixtureSessionCookie));
  if (!session) throw new CustomerPortalAccessError('A verified fixture session is required');
  return { user: session.user, supabase: { auth: { getClaims: async () => ({ data: { claims: session.claims } }) } } };
}

export async function getCanonicalCustomerResource(resource, reference, cursor, verified) {
  const {request,sessions} = browser.getStore();
  const session = sessions.get(cookieValue(request,fixtureSessionCookie));
  if (!session || verified?.user?.id !== session.user.id) throw new CustomerPortalAccessError('A verified fixture session is required');
  return session.customerResource(resource,reference,cursor);
}

export async function cookies() {
  const { request } = browser.getStore();
  return { get: name => ({ value: cookieValue(request, name) }) };
}
