import { mobileFeatureForResource } from '@/packages/mobile-foundation/src/mobileConfig';
import { withMobileFeature } from './configRuntime';
import { customerListPage } from '@/lib/customerPortal/invoicePagination'
import { customerNotificationPage } from '@/lib/customerPortal/customerMessages'
import { portalCustomerReferences } from '@/lib/customerPortal/identityReferences';
import { extraRows, extraResources, type Extra } from './customerExtras';
import { loadCustomerDocumentLink } from './customerDocumentLookup';
import { createClient } from '@supabase/supabase-js';
import { isAuthServiceUnavailable } from '@/lib/supabase/authAvailability';
import { fetchOpsCustomerResource } from '@/lib/ops/client';
import { OpsError } from '@/lib/ops/errors';
import { createContractsHandler } from './contractsHandler';
import { normalizeResource, type Resource } from './customerResources';
import { configuredDocumentOrigins, invoiceDetail, invoiceDocument, supportCases, supportDetail, supportMessages } from './customerDetails';
import { listOpsCustomerSupportCases, fetchOpsCustomerSupportCase, listOpsCustomerSupportMessages } from '@/lib/ops/client/customerSupport';

function authClient(token?: string, signal?: AbortSignal) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Auth configuration unavailable');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      ...(signal ? { fetch: (input, init) => fetch(input, {
        ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      }) } : {}),
    },
  });
}

export async function authenticateMobile(token: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { data, error } = await authClient(undefined, signal).auth.getUser(token);
  signal?.throwIfAborted();
  if (isAuthServiceUnavailable(error)) throw error;
  return !error && data.user?.email_confirmed_at ? data.user.id : null;
}
export async function mobileIdentity(subject: string, token: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { data: profile, error } = await authClient(token, signal).from('customer_profiles')
    .select('customer_number,contract_customer_ref,external_customer_id,onboarding_state').eq('user_id', subject).maybeSingle();
  signal?.throwIfAborted();
  if (error) throw new OpsError('Kundkopplingen kan inte kontrolleras just nu.', 503, { code: 'customer_profile_unavailable' });
  const references = portalCustomerReferences(profile);
  if (!references.customerNumber && !references.externalCustomerId) {
    const pending = ['portal_email_confirmation_sent', 'portal_existing_customer_linked'].includes(profile?.onboarding_state ?? '');
    throw new OpsError('Kundkopplingen kunde inte bekräftas.', 409, { code: pending ? 'customer_binding_pending' : 'customer_binding_required' });
  }
  return { userId: subject, ...references };
}
export function customerResourceRoute(resource: Resource) {
  return withMobileFeature(mobileFeatureForResource(resource), createContractsHandler({
    enabled: () => process.env.GRIDEX_MOBILE_API_ENABLED === 'true', authenticate: authenticateMobile,
    contracts: async (subject, token, cursor, signal) => {
      const payload = await fetchOpsCustomerResource(await mobileIdentity(subject, token, signal), resource, undefined, cursor, signal);
      const items = normalizeResource(resource, payload);
      return resource === 'invoices' || resource === 'sites' ? { items, page: customerListPage(payload, cursor, resource) } : items;
    },
  }, resource, resource === 'invoices' || resource === 'sites'));
}
export function customerDetailRoute(kind: 'invoiceDetail' | 'invoiceDocument' | 'support' | 'supportDetail', reference?: string, documentReference?: string) {
  return withMobileFeature(mobileFeatureForResource(kind), createContractsHandler({
    enabled: () => process.env.GRIDEX_MOBILE_API_ENABLED === 'true', authenticate: authenticateMobile,
    contracts: async (subject, token, cursor, signal) => {
      const customer = await mobileIdentity(subject, token, signal);
      if (kind === 'support') {
        const payload = await listOpsCustomerSupportCases(customer, { limit: 50, ...(cursor ? { cursor } : {}) }, signal);
        const page = (payload as unknown as { page?: { has_more?: unknown; next_cursor?: unknown } }).page;
        const hasMore = typeof page?.has_more === 'boolean' ? page.has_more : null;
        const nextCursor = typeof page?.next_cursor === 'string' && page.next_cursor.length <= 2048 ? page.next_cursor : null;
        if (hasMore === true && !nextCursor) throw new Error('Incomplete pagination');
        return { items: supportCases(payload), page: { hasMore, nextCursor: hasMore === false ? null : nextCursor } };
      }
      if (!reference || !/^[A-Za-z0-9_-]{1,240}$/.test(reference)) throw new Error('Invalid reference');
      if (kind === 'supportDetail') {
        if (cursor) {
          const result = await listOpsCustomerSupportMessages(customer, reference, cursor, signal);
          return { items: [{ reference, messages: supportMessages(result.data) }],
            page: { hasMore: Boolean(result.nextCursor), nextCursor: result.nextCursor ?? null } };
        }
        const detail = await fetchOpsCustomerSupportCase(customer, reference, signal);
        const hasMore = Boolean(detail.nextCursor);
        const item = supportDetail(detail, { data: detail.data.messages, page: { has_more: hasMore } }, reference);
        return { items: [item], page: { hasMore, nextCursor: detail.nextCursor ?? null } };
      }
      const origins = configuredDocumentOrigins();
      if (kind === 'invoiceDocument') {
        if (!documentReference || !/^[A-Za-z0-9_-]{1,240}$/.test(documentReference)) throw new Error('Invalid document reference');
        const payload = await fetchOpsCustomerResource(customer, 'invoices', reference, new URLSearchParams({
          document_reference: documentReference,
        }), signal);
        return [invoiceDocument(payload, reference, documentReference, origins)];
      }
      return [invoiceDetail(await fetchOpsCustomerResource(customer, 'invoices', reference, undefined, signal), reference, origins)];
    },
  }, kind, kind === 'support' || kind === 'supportDetail'));
}

export function customerExtraRoute(kind: Extra) {
 const paginated = kind === 'documents' || kind === 'notifications';
 return withMobileFeature(mobileFeatureForResource(kind), createContractsHandler({enabled:()=>process.env.GRIDEX_MOBILE_API_ENABLED==='true',authenticate:authenticateMobile,
 contracts:async(subject,token,cursor,signal)=>{
   const resource = extraResources[kind];
   const identity = await mobileIdentity(subject,token,signal);
   const read = (next: string | null | undefined) => fetchOpsCustomerResource(identity,resource,undefined,next,signal);
   const payload = kind === 'notifications' ? await customerNotificationPage(subject,cursor,read,signal) : await read(cursor);
   const items = extraRows(kind,payload,configuredDocumentOrigins());
   return paginated ? { items, page: customerListPage(payload,cursor,resource) } : items;
 }},kind,paginated));
}
export function customerDocumentRoute(reference:string, version?: string) {
 return withMobileFeature('documents', createContractsHandler({enabled:()=>process.env.GRIDEX_MOBILE_API_ENABLED==='true',authenticate:authenticateMobile,
 contracts:async(subject,token,_cursor,signal)=>[{
   ...await loadCustomerDocumentLink(await mobileIdentity(subject,token,signal), reference, configuredDocumentOrigins(), version, signal),
   ...(version !== undefined ? { version } : {}),
 }]},'customerDocument'));
}
