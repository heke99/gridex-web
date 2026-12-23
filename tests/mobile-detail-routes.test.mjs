import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { invoicePayload, invoiceId, documentId, caseId, supportPayload, messagesPayload } from './mobile-detail-fixtures.mjs';
import { parseCustomerRows } from '../apps/mobile/src/customerData.ts';
import { OpsError } from '../lib/ops/errors.ts';
const env = ['GRIDEX_MOBILE_API_ENABLED','NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','GRIDEX_MOBILE_DOCUMENT_ORIGINS'];
const old = env.map(k => process.env[k]);
after(() => { env.forEach((k,i) => old[i] === undefined ? delete process.env[k] : process.env[k] = old[i]); delete globalThis.__mobileReadFixture; });
const tokens = { 'mobile-session-one-123456': 'customer-one', 'mobile-session-two-123456': 'customer-two' };
let calls, documentUrl, paidAt, suppressListDocumentLink, customerProfile;
const users = token => tokens[token] ? { id: tokens[token], email_confirmed_at: '2026-01-01' } : null;
function assertIdentity(identity) { assert.ok(['customer-one','customer-two'].includes(identity.userId)); assert.equal(identity.customerNumber, `number-${identity.userId}`); }
globalThis.__mobileReadFixture = {
  createClient: (_url, _key, options) => ({
    auth: { getUser: async token => { calls.push('auth'); return { data: { user: users(token) }, error: null }; } },
    from: table => { assert.equal(table, 'customer_profiles'); return { select: () => ({ eq: (column, subject) => {
      assert.equal(column, 'user_id'); const bearer = options.global.headers.Authorization.slice(7);
      assert.equal(users(bearer)?.id, subject); calls.push(`profile:${subject}`);
      return { maybeSingle: async () => customerProfile(subject) };
    } }) }; },
  }),
  resource: async (identity, resource, reference, cursor) => {
    assertIdentity(identity); calls.push(`ops:${identity.userId}:${resource}:${reference}`);
    if (resource === 'documents' && cursor instanceof URLSearchParams) {
      calls.push('ops-document-reference');
      const ownReference = `ref-${identity.userId}`;
      assert.deepEqual([...cursor.keys()], []);
      return { data: [{ document_reference: ownReference, secure_url: documentUrl }] };
    }
    if (resource !== 'invoices') { const ref = `ref-${identity.userId}`; const row = { customer_reference: ref, notification_reference: ref, document_reference: ref, power_of_attorney_reference: ref, acceptance_reference: ref, display_name: 'Own name', title: 'Own title', message: 'Own message', scope: ['read'], secure_url: documentUrl, portal_identity: 'must-not-leak' }; return { data: resource === 'me' ? row : [row] }; }
    if (!reference) {
      assert.ok(cursor === undefined || cursor === 'opaque+/=');
      return { data: [{ invoice_reference: cursor ? 'invoice_second' : invoiceId }],
        page: { has_more: !cursor, next_cursor: cursor ? null : 'opaque+/=' } };
    }
    if (identity.userId !== 'customer-one' || reference !== invoiceId) throw new Error('foreign or missing invoice');
    const p = invoicePayload();
    p.data.documents[0].secure_url = documentUrl;
    if (paidAt) Object.assign(p.data.invoice, { paid_at: paidAt, status: "paid" });
    if (cursor instanceof URLSearchParams) {
      calls.push('ops-document-projection');
      delete p.data.lines;
      p.data.documents = p.data.documents.filter(row => row.document_reference === cursor.get('document_reference'));
    } else if (suppressListDocumentLink) {
      delete p.data.documents[0].secure_url;
    }
    return p;
  },
  cases: async identity => { assertIdentity(identity); calls.push(`cases:${identity.userId}`); return { data: [supportPayload(identity.userId === 'customer-one' ? caseId : `support_case_${'z'.repeat(24)}`).data] }; },
  caseDetail: async (identity, reference) => { assertIdentity(identity); calls.push(`case:${identity.userId}`); if (identity.userId !== 'customer-one' || reference !== caseId) throw new Error('foreign case'); const payload = supportPayload(); payload.data.messages = messagesPayload().data; return { ...payload, nextCursor: 'thread-page-2' }; },
  messages: async (identity, reference, cursor) => { assertIdentity(identity); calls.push(`messages:${identity.userId}`); if (identity.userId !== 'customer-one' || reference !== caseId) throw new Error('foreign case'); assert.equal(cursor, 'thread-page-2'); const payload = messagesPayload(); payload.data[0].message_reference += '2'; return payload; },
};
const invoice = (await import('../app/api/mobile/customer/invoices/[id]/route.ts')).GET;
const document = (await import('../app/api/mobile/customer/invoices/[id]/documents/[documentRef]/route.ts')).GET;
const cases = (await import('../app/api/mobile/customer/support/route.ts')).GET;
const detail = (await import('../app/api/mobile/customer/support/[id]/route.ts')).GET;
beforeEach(() => { calls = []; paidAt = null; suppressListDocumentLink = false; documentUrl = 'https://files.example.test/invoice.pdf?signature=test-only'; process.env.GRIDEX_MOBILE_API_ENABLED = 'true'; process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://tenant.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'public-test-key'; process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = 'https://files.example.test'; customerProfile = subject => ({ data: { customer_number: `number-${subject}`, external_customer_id: `external-${subject}` }, error: null }); });
const request = (token = 'mobile-session-one-123456', query = '') => new Request(`https://tenant.test/api/mobile/customer/resource${query}`, { headers: { Authorization: `Bearer ${token}`, 'x-gridex-customer-number': 'foreign-customer', 'x-gridex-auth-user-id': 'foreign-user' } });
const context = (id = invoiceId, doc = documentId) => ({ params: Promise.resolve({ id, documentRef: doc }) });

test('actual invoice route uses verified subject and the correct detail envelope', async () => {
  const response = await invoice(request(), context()); assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const data = (await response.json()).data.invoiceDetail[0]; assert.equal(data.reference, invoiceId); assert.equal(data.lines[0].amountIncVat, 125);
  assert.deepEqual([data.amountExVat, data.vatAmount, data.amount], [100, 25, 125]);
  assert.equal(data.paidAt, null);
  assert.ok(!JSON.stringify(data).includes('must-not-leak')); assert.ok(calls.includes('profile:customer-one'));
});

test('an authenticated app session distinguishes missing, pending and revoked customer binding from storage failure', async () => {
  const { GET } = await import('../app/api/mobile/customer/contracts/route.ts');
  for (const [profile, status, code] of [[{ data: null, error: null }, 409, 'customer_binding_required'],
    [{ data: { onboarding_state: 'portal_email_confirmation_sent' }, error: null }, 409, 'customer_binding_pending'],
    [{ data: null, error: new Error('internal storage problem') }, 503, undefined]]) {
    calls.length = 0;
    customerProfile = () => profile;
    const response = await GET(request());
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, code);
    assert.deepEqual(calls, ['auth', 'profile:customer-one']);
  }
  customerProfile = () => ({ data: { contract_customer_ref: 'number-customer-one', external_customer_id: 'external-customer-one' }, error: null });
  const fixture = globalThis.__mobileReadFixture;
  const original = fixture.resource;
  try {
    fixture.resource = async identity => { assertIdentity(identity); throw new OpsError('internal OPS denial', 403, { code: 'customer_portal_link_required' }); };
    const denied = await GET(request());
    assert.equal(denied.status, 409);
    assert.equal((await denied.json()).code, 'customer_binding_out_of_sync');
    fixture.resource = async identity => { assertIdentity(identity); return { data: [{ contract_reference: 'linked-contract', status: 'active' }] }; };
    const restored = await GET(request());
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).data.contracts[0].reference, 'linked-contract');
  } finally { fixture.resource = original; }
});
test('invoice attachment keeps its open action when the list response omits its temporary link', async () => {
  suppressListDocumentLink = true;
  const listed = (await (await invoice(request(), context())).json()).data.invoiceDetail[0].documents[0];
  assert.equal(listed.available, true);
  assert.equal(listed.url, undefined);
  const opened = await document(request(), context());
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).data.invoiceDocument[0].url, documentUrl);
});
test('cancelling the mobile contracts request also cancels the scoped OPS read', async () => {
  const { GET } = await import('../app/api/mobile/customer/contracts/route.ts');
  const controller = new AbortController();
  const fixture = globalThis.__mobileReadFixture;
  const original = fixture.resource;
  const started = Promise.withResolvers();
  fixture.resource = (_identity, resource, _reference, _cursor, signal) => {
    assert.equal(resource, 'contracts');
    started.resolve(signal);
    return new Promise(() => {});
  };
  try {
    const response = GET(new Request(request(), { signal: controller.signal }));
    const signal = await started.promise;
    assert.equal(signal.aborted, false);
    controller.abort();
    assert.equal((await response).status, 499);
    assert.equal(signal.aborted, true);
  } finally {
    fixture.resource = original;
  }
});

test('actual contracts API and app parser retain scoped prices, dates and binding terms', async () => {
  const { GET } = await import('../app/api/mobile/customer/contracts/route.ts');
  const fixture = globalThis.__mobileReadFixture;
  const original = fixture.resource;
  fixture.resource = (identity, resource) => {
    assertIdentity(identity);
    assert.equal(resource, 'contracts');
    return { data: [
      { contract_reference: `${identity.userId}-scheduled`, status: 'signed', start_date: '2099-12-09',
        requested_start_date: '2099-12-01', confirmed_start_date: '2099-12-09', actual_start_date: null,
        contract_type: 'mixed', facility_reference: 'facility_fixture', energy_direction: 'consumption',
        fixed_price_ore_per_kwh: 86.25, variable_fee_ore_per_kwh: 2.5, monthly_fee_sek: 49, invoice_fee_sek: 0, binding_months: 12,
        notice_months: 0, auto_renew_enabled: false, internal_note: 'must-not-leak' },
      { contract_reference: `${identity.userId}-active`, status: 'active', actual_start_date: '2026-11-01', facility_reference: 'facility_other', energy_direction: 'production' },
    ] };
  };
  try {
    const response = await GET(request());
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /must-not-leak/);
    const [scheduled, active] = parseCustomerRows('contracts', body);
    assert.deepEqual(scheduled, { reference: 'customer-one-scheduled', name: null, status: 'signed', startDate: '2099-12-09',
      requestedStartDate: '2099-12-01', confirmedStartDate: '2099-12-09', facilityReference: 'facility_fixture', lifecycle: 'upcoming',
      energyDirection: 'consumption', priceModel: 'mixed', monthlyFee: 49, invoiceFee: 0, fixedPrice: 86.25,
      variableFee: 2.5, bindingMonths: 12, noticeMonths: 0, autoRenew: 'no' });
    assert.equal(active.lifecycle, 'current');
    assert.equal(active.actualStartDate, '2026-11-01');
    assert.equal(active.fixedPrice, undefined);
  } finally { fixture.resource = original; }
});
test('paid invoice detail retains the payment instant and shares Swedish date formatting', async () => {
  paidAt = '2026-11-30T23:30:00Z';
  const response = await invoice(request(), context());
  assert.equal(response.status, 200);
  const data = (await response.json()).data.invoiceDetail[0];
  assert.equal(data.paidAt, paidAt);
  const { formatCustomerDate } = await import('../packages/mobile-foundation/src/customerDate.ts');
  assert.equal(formatCustomerDate(data.paidAt), '2026-12-01');
  assert.equal(formatCustomerDate('2026-02-30'), '—');
});
test('mobile invoice list preserves the OPS cursor and signals the last page', async () => {
  const { GET } = await import('../app/api/mobile/customer/invoices/route.ts');
  const first = await GET(request());
  assert.equal(first.status, 200);
  assert.deepEqual((await first.json()).page, { hasMore: true, nextCursor: 'opaque+/=' });
  const second = await GET(request(undefined, '?cursor=opaque%2B%2F%3D'));
  assert.equal(second.status, 200);
  const body = await second.json();
  assert.equal(body.data.invoices[0].reference, 'invoice_second');
  assert.deepEqual(body.page, { hasMore: false, nextCursor: null });
  assert.equal((await GET(request(undefined, '?cursor=one&cursor=two'))).status, 400);
});
test('actual detail and document routes deny cross-customer access without reflecting invoice content', async () => {
  for (const route of [invoice, document]) {
    const response = await route(request('mobile-session-two-123456'), context()); assert.equal(response.status, 503);
    const body = await response.text(); assert.ok(!body.includes('10001')); assert.ok(!body.includes('signature'));
  }
});
test('a retired invoice link is not offered for opening', async () => {
  documentUrl = null;
  const listed = (await (await invoice(request(), context())).json()).data.invoiceDetail[0].documents[0];
  assert.equal(listed.available, false);
});

for (const [kind, field] of [['contracts','contract_reference'], ['powers','power_of_attorney_reference'], ['acceptances','acceptance_reference']]) {
  test(kind + ' exposes and consumes the continuation under the verified account', async t => {
    const get = (await import('../app/api/mobile/customer/'+kind+'/route.ts')).GET;
    const original = globalThis.__mobileReadFixture.resource;
    t.after(() => { globalThis.__mobileReadFixture.resource = original; });
    globalThis.__mobileReadFixture.resource = async (identity, resource, id, cursor) => {
      assert.equal(identity.userId, 'customer-one');
      return { data: [{ [field]: cursor || 'first' }], page: { has_more: !cursor, next_cursor: cursor ? null : 'second' } };
    };
    assert.equal((await (await get(request())).json()).page?.nextCursor, 'second');
    const last = await (await get(request(undefined, '?cursor=second'))).json();
    assert.equal(last.data[kind][0].reference, 'second');
    assert.equal(last.page.hasMore, false);
    assert.equal((await get(request(undefined, '?cursor=x&cursor=y'))).status, 400);
  });
}
test('document route rechecks Auth/OPS and only returns an attached approved link', async () => {
  const response = await document(request(), context()); assert.equal(response.status, 200);
  assert.ok(calls.includes('ops-document-projection'));
  assert.equal((await response.json()).data.invoiceDocument[0].reference, documentId);
  assert.ok(calls.includes('auth')); assert.ok(calls.some(v => v.startsWith('ops:')));
  assert.equal((await document(request(), context(invoiceId, 'foreign-document'))).status, 503);
});
test('document route fails closed on expired/untrusted URLs and missing origin configuration', async () => {
  for (const value of [null, 'javascript:alert(1)', 'https://files.example.test.evil.test/a']) { documentUrl = value; assert.equal((await document(request(), context())).status, 503); }
  documentUrl = 'https://files.example.test/a'; delete process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS;
  assert.equal((await document(request(), context())).status, 503);
});
test('actual support list resolves different verified customers independently', async () => {
  const one = await (await cases(request())).json(); const two = await (await cases(request('mobile-session-two-123456'))).json();
  assert.notEqual(one.data.support[0].reference, two.data.support[0].reference);
  assert.ok(!JSON.stringify(one).includes('must-not-leak'));
});
test('actual support detail reads initial messages once and fetches the next page separately', async () => {
  calls = [];
  const response = await detail(request(), context(caseId)); assert.equal(response.status, 200);
  const body = await response.json(); assert.equal(body.data.supportDetail[0].messages[0].author, 'staff');
  assert.ok(!JSON.stringify(body).includes('must-not-leak'));
  assert.deepEqual(body.page, { hasMore: true, nextCursor: 'thread-page-2' });
  assert.deepEqual(calls.filter(call => /^(case|messages):/.test(call)), ['case:customer-one']);
  const nextResponse = await detail(request(undefined, '?cursor=thread-page-2'), context(caseId));
  assert.equal(nextResponse.status, 200);
  const next = await nextResponse.json();
  assert.deepEqual(next.page, { hasMore: false, nextCursor: null });
  assert.notEqual(next.data.supportDetail[0].messages[0].reference, body.data.supportDetail[0].messages[0].reference);
  assert.ok(!JSON.stringify(next).includes('must-not-leak'));
  assert.deepEqual(calls.filter(call => /^(case|messages):/.test(call)), ['case:customer-one', 'messages:customer-one']);
  assert.equal((await detail(request('mobile-session-two-123456'), context(caseId))).status, 503);
});
test('all new routes reject bearer failures and customer query overrides before OPS', async () => {
  for (const [route, ctx] of [[invoice,context()], [document,context()], [cases,undefined], [detail,context(caseId)]]) {
    calls = []; assert.equal((await route(request('invalid-token-1234567'), ctx)).status, 401); assert.ok(!calls.some(v => v.startsWith('ops:')));
    calls = []; assert.equal((await route(request(undefined, '?customerId=foreign'), ctx)).status, 400); assert.equal(calls.length, 0);
  }
});
test('disabled mobile routes do not query providers', async () => {
  process.env.GRIDEX_MOBILE_API_ENABLED = 'false';
  assert.equal((await invoice(request(), context())).status, 404); assert.equal(calls.length, 0);
});

test('actual support POST binds verified subject and preserves retry key', async () => {
 const post = (await import('../app/api/mobile/customer/support/route.ts')).POST;
 globalThis.__mobileReadFixture.createCase = async (identity, input, key) => { assert.equal(identity.userId,'customer-one'); assert.deepEqual(input,{title:'Question',message:'Hello'}); assert.equal(key,'create-attempt-123'); return supportPayload(); };
 const req = new Request('https://tenant.test/support',{method:'POST',headers:{authorization:'Bearer mobile-session-one-123456','content-type':'application/json','idempotency-key':'create-attempt-123'},body:JSON.stringify({title:'Question',message:'Hello'})});
 const response = await post(req);
 assert.equal(response.status, 201);
 assert.equal(response.headers.get('cache-control'), 'private, no-store');
 const receipt = await response.json();
 assert.equal(receipt.data.supportCase.reference, caseId);
 assert.ok(!JSON.stringify(receipt).includes('must-not-leak'));
});
test('actual reply route delegates ownership to canonical OPS and never creates a foreign message', async () => {
 const post = (await import('../app/api/mobile/customer/support/[id]/messages/route.ts')).POST;
 globalThis.__mobileReadFixture.reply = async (identity, reference) => { assert.equal(reference,caseId); if(identity.userId !== 'customer-one')throw Object.assign(Error('foreign'),{status:403}); return {data: {...messagesPayload().data[0], author_type: 'customer', body: 'Reply'}}; };
 for(const [token,status] of [['mobile-session-one-123456',201],['mobile-session-two-123456',403]]) {
  const req = new Request('https://tenant.test/support',{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json','idempotency-key':'reply-attempt-123'},body:JSON.stringify({message:'Reply'})});
  const response = await post(req, context(caseId));
  assert.equal(response.status, status);
  const receipt = await response.json();
  if (status === 201) {
    assert.equal(receipt.data.caseReference, caseId);
    assert.equal(receipt.data.message.body, 'Reply');
    assert.equal(receipt.data.message.author, 'customer');
    assert.ok(!JSON.stringify(receipt).includes('must-not-leak'));
  } else assert.equal(receipt.data, undefined);
 }
});

for (const kind of ['profile','notifications','documents','powers','acceptances']) test(`actual ${kind} route isolates verified customers and rejects overrides`, async () => {
 const get = (await import(`../app/api/mobile/customer/${kind}/route.ts`)).GET;
 const first = await get(request()); assert.equal(first.status,200); assert.equal(first.headers.get('cache-control'),'private, no-store');
 const body = await first.json(); assert.equal(body.data[kind][0].reference,'ref-customer-one'); assert.ok(!JSON.stringify(body).includes('must-not-leak')); assert.ok(!JSON.stringify(body).includes('signature'));
 const second = await (await get(request('mobile-session-two-123456'))).json(); assert.equal(second.data[kind][0].reference,'ref-customer-two');
 assert.equal((await get(request(undefined,'?customerId=foreign'))).status,400);
 assert.equal((await get(request('invalid-token-1234567'))).status,401);
 process.env.GRIDEX_MOBILE_API_ENABLED='false'; assert.equal((await get(request())).status,404);
});
test('general document opening rechecks ownership and approved origins', async () => {
 const get = (await import('../app/api/mobile/customer/documents/[id]/open/route.ts')).GET;
 const ctx = {params:Promise.resolve({id:'ref-customer-one'})};
 assert.equal((await get(request(),ctx)).status,200);
 assert.ok(calls.includes('ops-document-reference'));
 assert.equal((await get(request('mobile-session-two-123456'),ctx)).status,503);
 documentUrl='https://evil.test/a'; assert.equal((await get(request(),ctx)).status,503);
});

test('actual mobile phone update uses verified profile and requires accepted OPS completion',async()=>{
 const post=(await import('../app/api/mobile/customer/profile/route.ts')).POST;
 let status='accepted';globalThis.__mobileReadFixture.profileUpdate=async input=>{assert.equal(input.identity.userId,'customer-one');assert.deepEqual(input.profile,{phone:'0701234567'});assert.equal(input.idempotencyKey,'phone-update-123');return {ok:true,status,data:{profile_updated:true}};};
 const req=(phone='0701234567')=>new Request('https://tenant.test/profile',{method:'POST',headers:{authorization:'Bearer mobile-session-one-123456','content-type':'application/json','idempotency-key':'phone-update-123'},body:JSON.stringify({phone})});
 assert.equal((await post(req())).status,200);status='submitted';assert.equal((await post(req())).status,503);
 status='accepted';globalThis.__mobileReadFixture.profileProjectionPending=true;
 assert.deepEqual((await (await post(req())).json()).data,{accepted:true,projectionPending:true});
 globalThis.__mobileReadFixture.profileProjectionPending=false;
 assert.equal((await post(req('070+1234567'))).status,400);
 globalThis.__mobileReadFixture.profileUpdate=async()=>{throw Object.assign(new Error('Invalid phone'),{status:422});};
 assert.equal((await post(req())).status,422);
});
test('actual notification read uses the verified write receipt without rereading the notification list', async () => {
  const post = (await import('../app/api/mobile/customer/notifications/read/route.ts')).POST;
  const reference = `notification_${'a'.repeat(24)}`;
  let confirmed = true;
  globalThis.__mobileReadFixture.readNotification = async (identity, input) => {
    if (identity.userId !== 'customer-one') throw Object.assign(Error('foreign'), { status: 404 });
    assert.deepEqual(input.notificationIds, [reference]);
    if (!confirmed) throw new Error('response missing a read receipt');
    return { readAt: '2026-11-06T12:00:00Z' };
  };
  const req = (token = 'mobile-session-one-123456') => new Request('https://tenant.test/notifications/read', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'notification-read-123' },
    body: JSON.stringify({ reference }),
  });
  const response = await post(req());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.readAt, '2026-11-06T12:00:00Z');
  assert.ok(!calls.some(call => call.includes(':notifications:')));
  confirmed = false;
  assert.equal((await post(req())).status, 503);
  assert.equal((await post(req('mobile-session-two-123456'))).status, 404);
});
