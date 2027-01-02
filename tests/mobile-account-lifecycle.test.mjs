import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {AuthRetryableFetchError, AuthApiError} from '../apps/mobile/node_modules/@supabase/supabase-js/dist/index.mjs';
import React from '../apps/mobile/node_modules/react/index.js';
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';
import { invoiceDetail, supportDetail } from '../lib/mobile/customerDetails.ts';
import { invoiceId, documentId, caseId, invoicePayload, supportPayload, messagesPayload } from './mobile-detail-fixtures.mjs';
import {gridexBrand} from '../apps/mobile/brands/gridex.mjs';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; delete globalThis.__mobileFixture; });
const { act } = Renderer;
const listeners = new Set();
let authListener, current, session, refreshes, loginError, fetchCalls, handler;
const fixture = {
  appState: { currentState: 'active', addEventListener: (_name, fn) => { listeners.add(fn); return { remove: () => listeners.delete(fn) }; } },
  client: { auth: {
    getSession: async () => ({ data: { session }, error: null }),
    refreshSession: async () => { refreshes++; return { data: { session }, error: null }; },
    signInWithPassword: async () => { if (loginError) return { error: Error('wrong password'), data: { session: null } }; session = { access_token: 'verified-token' }; return { data: { session } }; },
    signOut: async () => { session = null; authListener?.('SIGNED_OUT'); return {}; },
    onAuthStateChange: fn => { authListener = fn; return { data: { subscription: { unsubscribe() { authListener = null; } } } }; },
    startAutoRefresh() {}, stopAutoRefresh() {},
  } },
};
globalThis.__mobileFixture = fixture;
const { useCustomerAccount } = await import('../apps/mobile/src/useCustomerAccount.ts');
const { ConsumptionPanel, consumptionPeriod } = await import('../apps/mobile/src/ConsumptionPanel.tsx');
const { ChargingOrdersPanel } = await import('../apps/mobile/src/ChargingOrdersPanel.tsx');
const { ChargingPanel } = await import('../apps/mobile/src/ChargingPanel.tsx');
const { ChargingDetailPanel } = await import('../apps/mobile/src/ChargingDetailPanel.tsx');
const { useChargingLinkExpired } = await import('../apps/mobile/src/useChargingLinkExpired.ts');
function Probe({ consumption = false } = {}) { current = useCustomerAccount('test-brand', consumption); return null; }
async function mount(saved = false, consumption = false) {
  session = saved ? { access_token: 'remembered-token', ...(typeof saved === 'string' ? { user: { id: saved } } : {}) } : null;
  refreshes = 0; loginError = false; fetchCalls = 0;
  fixture.appState.currentState = 'active';
  handler = async () => Response.json({ data: { contracts: [{ reference: 'own-contract', name: null, status: null, startDate: null }] } });
  globalThis.fetch = async (...args) => { fetchCalls++; return handler(...args); };
  let view; await act(async () => { view = Renderer.create(React.createElement(Probe, { consumption })); });
  const unmount = () => act(async () => view.unmount());
  unmount.showConsumption = value => act(async () => view.update(React.createElement(Probe, { consumption: value })));
  return unmount;
}
test('remembered sessions are refreshed before displaying customer data', async () => {
  const unmount = await mount(true);
  assert.equal(refreshes, 1); assert.equal(fetchCalls, 1); assert.equal(current.rows[0].reference, 'own-contract');
  await unmount();
});
test('customer binding recovery keeps the verified app session and clears revoked customer data', async () => {
  const unmount = await mount('account-with-activation');
  handler = async () => Response.json({ code: 'customer_binding_required' }, { status: 409 });
  await act(async () => current.select('contracts'));
  assert.equal(current.authenticated, true);
  assert.equal(current.bindingProblem, 'customer_binding_required');
  assert.equal(current.rows, null);
  handler = async () => Response.json({ data: { contracts: [{ reference: 'confirmed', name: null, status: null, startDate: null }] } });
  await act(async () => current.retry());
  assert.equal(current.bindingProblem, null);
  assert.equal(current.rows[0].reference, 'confirmed');
  assert.ok(session);
  await unmount();
});
test('unsent support text survives restart for its owner and confirmed writes clear it before releasing the attempt key', async t => {
  const storage = { storage: new Map(), rejectDeletion: false };
  globalThis.__supportDraftFixture = storage;
  t.after(() => { delete globalThis.__supportDraftFixture; });
  const draft = { title: 'Fråga', message: 'Kontrollera min faktura 🧾. '.repeat(40), category: 'invoice' };
  const sent = [];
  const openSupport = async () => {
    handler = async (_url, init) => {
      if (init.method !== 'POST') return Response.json({ data: { support: [] } });
      sent.push(init.headers['Idempotency-Key']);
      return Response.json({ data: { accepted: true } });
    };
    await act(async () => current.select('support'));
  };
  let unmount = await mount('draft-owner');
  await openSupport();
  await act(async () => current.saveSupportDraft('new', draft));
  await unmount();
  unmount = await mount('other-customer');
  await openSupport();
  assert.equal(current.supportDrafts.new, undefined);
  await unmount();
  unmount = await mount('draft-owner');
  await openSupport();
  assert.deepEqual(current.supportDrafts.new, draft);
  storage.rejectDeletion = true;
  await act(async () => assert.equal(await current.submitSupport(draft.title, draft.message, undefined, draft.category), true));
  await unmount();
  storage.rejectDeletion = false;
  unmount = await mount('draft-owner');
  await openSupport();
  assert.deepEqual(current.supportDrafts.new, draft);
  await act(async () => assert.equal(await current.submitSupport(draft.title, draft.message, undefined, draft.category), true));
  assert.deepEqual(sent, [sent[0], sent[0]]);
  assert.ok(sent[0]);
  await unmount();
  unmount = await mount('draft-owner');
  await openSupport();
  assert.equal(current.supportDrafts.new, undefined);
  await unmount();
});
test('bad passwords display an error even when local signout emits SIGNED_OUT', async () => {
  const unmount = await mount(); loginError = true;
  await act(async () => { await current.login('customer@example.test', 'wrong'); });
  assert.equal(current.authenticated, false); assert.ok(current.error); assert.equal(fetchCalls, 0);
  await unmount();
});
test('logout invalidates late customer responses and removes saved session', async () => {
  const unmount = await mount(); let resolve;
  handler = () => new Promise(r => { resolve = r; });
  let pending; await act(async () => { pending = current.login('c@example.test', 'password'); });
  await act(async () => current.logout()); assert.equal(current.rows, null);
  await act(async () => { resolve(Response.json({ data: { contracts: [{ reference: 'stale', name: null, status: null, startDate: null }] } })); await pending; });
  assert.equal(current.rows, null); assert.equal(current.authenticated, false); assert.equal(session, null);
  await unmount();
});
test('background clears customer rows and foreground revalidates saved session', async () => {
  const unmount = await mount(true);
  await act(async () => { fixture.appState.currentState = 'background'; for (const fn of listeners) fn('background'); });
  assert.equal(current.rows, null); assert.equal(current.active, false);
  await act(async () => { fixture.appState.currentState = 'active'; for (const fn of listeners) fn('active'); });
  assert.equal(refreshes, 2); assert.equal(current.rows[0].reference, 'own-contract');
  await unmount();
});
test('resource requests remain independent when invoices are unavailable', async () => {
  const unmount = await mount(true);
  handler = async () => new Response('', { status: 503 });
  await act(async () => { await current.select('invoices'); });
  assert.equal(current.authenticated, true); assert.equal(current.rows, null); assert.ok(current.error);
  handler = async () => Response.json({ data: { sites: [{ reference: 'own-site', address: null, postalCode: null, city: null, facilityId: null, priceArea: null, status: null }] } });
  await act(async () => { await current.select('sites'); });
  assert.equal(current.rows[0].reference, 'own-site'); assert.equal(current.error, '');
  await unmount();
});

test('invoice detail retry and foreground restoration preserve the selected invoice', async () => {
  const unmount = await mount(true); const paths = [];
  handler = async url => { paths.push(new URL(url).pathname); return Response.json({ data: { invoiceDetail: [invoiceDetail(invoicePayload(), invoiceId, [])] } }); };
  await act(async () => { await current.select('invoiceDetail', invoiceId); });
  assert.equal(current.invoice.reference, invoiceId);
  await act(async () => { await current.retry(); });
  await act(async () => { fixture.appState.currentState = 'background'; for (const fn of listeners) fn('background'); });
  assert.equal(current.invoice, null);
  await act(async () => { fixture.appState.currentState = 'active'; for (const fn of listeners) fn('active'); });
  assert.equal(current.invoice.reference, invoiceId);
  assert.ok(paths.every(p => p.endsWith(`/invoices/${invoiceId}`)));
  await unmount();
});
test('support detail retry preserves case and late messages cannot reappear after logout', async () => {
  const unmount = await mount(true);
  handler = async () => Response.json({ data: { supportDetail: [supportDetail(supportPayload(), messagesPayload(), caseId)] } });
  await act(async () => { await current.select('supportDetail', caseId); });
  assert.equal(current.support.reference, caseId);
  let resolve; handler = () => new Promise(r => { resolve = r; });
  let pending; await act(async () => { pending = current.retry(); });
  await act(async () => current.logout());
  await act(async () => { resolve(Response.json({ data: { supportDetail: [supportDetail(supportPayload(), messagesPayload(), caseId)] } })); await pending; });
  assert.equal(current.support, null); assert.equal(current.authenticated, false);
  await unmount();
});
test('support continuation retains earlier messages, deduplicates and retries the same cursor', async () => {
  const unmount = await mount(true);
  session.user = { id: 'verified-customer' };
  const detail = supportDetail(supportPayload(), messagesPayload(), caseId);
  const first = detail.messages[0];
  const second = { ...first, reference: 'message-second', body: 'Nästa svar' };
  const queries = [];
  handler = async url => {
    const cursor = new URL(url).searchParams.get('cursor');
    queries.push(cursor);
    if (!cursor) return Response.json({ data: { supportDetail: [detail] }, page: { nextCursor: 'more+=' } });
    if (queries.length === 2) return new Response(null, { status: 503 });
    return Response.json({ data: { supportDetail: [{ reference: caseId, messages: [first, second] }] }, page: { nextCursor: null } });
  };
  try {
    await act(async () => current.select('supportDetail', caseId));
    await act(async () => current.loadMore());
    assert.deepEqual(current.support.messages, [first]);
    assert.ok(current.error);
    await act(async () => current.retry());
    assert.deepEqual(current.support.messages, [first, second]);
    assert.deepEqual(queries, [null, 'more+=', 'more+=']);
    assert.equal(current.nextCursor, null);
  } finally {
    await unmount();
  }
});
test('document click fetches a new verified URL and sends no bearer to external opener', async () => {
  const unmount = await mount(true); let opened;
  handler = async (url, init) => {
    assert.ok(url.endsWith(`/invoices/${invoiceId}/documents/${documentId}`));
    assert.ok(init.headers.Authorization.startsWith('Bearer '));
    return Response.json({ data: { invoiceDocument: [{ reference: documentId, url: 'https://files.example.test/a?signature=test' }] } });
  };
  await act(async () => { await current.openDocument(invoiceId, documentId, (...args) => { assert.equal(args.length, 1); opened = args[0]; }); });
  assert.equal(opened, 'https://files.example.test/a?signature=test');
  await unmount();
});
test('logout while document request is pending suppresses external navigation', async () => {
  const unmount = await mount(true); let resolve, opened = false;
  handler = () => new Promise(r => { resolve = r; });
  let pending; await act(async () => { pending = current.openDocument(invoiceId, documentId, () => { opened = true; }); });
  await act(async () => current.logout());
  await act(async () => { resolve(Response.json({ data: { invoiceDocument: [{ reference: documentId, url: 'https://files.example.test/a' }] } })); await pending; });
  assert.equal(opened, false); assert.equal(current.authenticated, false);
  await unmount();
});
test('an unsafe document link is never opened and leaves a retryable error', async () => {
  const unmount = await mount(true); let opened = false;
  handler = async () => Response.json({ data: { invoiceDocument: [{ reference: documentId, url: 'javascript:alert(1)' }] } });
  await act(async () => { await current.openDocument(invoiceId, documentId, () => { opened = true; }); });
  assert.equal(opened, false); assert.ok(current.error);
  await unmount();
});

test('background while document request is pending suppresses external navigation', async () => {
  const unmount = await mount(true); let resolve, opened = false;
  handler = () => new Promise(r => { resolve = r; });
  let pending; await act(async () => { pending = current.openDocument(invoiceId, documentId, () => { opened = true; }); });
  await act(async () => { fixture.appState.currentState = 'background'; for (const fn of listeners) fn('background'); });
  await act(async () => { resolve(Response.json({ data: { invoiceDocument: [{ reference: documentId, url: 'https://files.example.test/a' }] } })); await pending; });
  assert.equal(opened, false); assert.equal(current.invoice, null);
  await unmount();
});

test('uncertain support submission retries the same key and confirmed new intent gets a new key', async () => {
 const unmount = await mount(true);session.user={id:'own-user'};const keys=[];let fail=true;
 handler=async (_url,init)=>{keys.push(init.headers['Idempotency-Key']);return fail?new Response('',{status:503}):Response.json({data:{accepted:true}},{status:201});};
 await act(async()=>{assert.equal(await current.submitSupport('Question','Hello'),false);});
 fail=false;await act(async()=>{assert.equal(await current.submitSupport('Question','Hello'),true);});
 assert.equal(keys[0],keys[1]);
 await act(async()=>{assert.equal(await current.submitSupport('Question','Hello'),true);});assert.notEqual(keys[1],keys[2]);
 await unmount();
});
test('uncertain support writes retain a SecureStore key after remount for the same account', async () => {
 let unmount = await mount(true);
 const keys = [];
 const create = async (_url, init) => { keys.push(init.headers['Idempotency-Key']); return new Response(null, { status: 503 }); };
 session.user = { id: 'durable-support-a' };
 handler = create;
 await act(async () => assert.equal(await current.submitSupport('Årsfaktura', 'Fråga 🧾'), false));
 await unmount();
 unmount = await mount(true);
 session.user = { id: 'durable-support-b' };
 handler = create;
 await act(async () => assert.equal(await current.submitSupport('Årsfaktura', 'Fråga 🧾'), false));
 await unmount();
 unmount = await mount(true);
 session.user = { id: 'durable-support-a' };
 handler = async (url, init) => { await create(url, init); return Response.json({ data: { accepted: true } }); };
 await act(async () => assert.equal(await current.submitSupport('Årsfaktura', 'Fråga 🧾'), true));
 assert.notEqual(keys[0], keys[1]);
 assert.equal(keys[0], keys[2]);
 await unmount();
});
test('support write receipts update the matching list and thread without rereads or duplicates', async () => {
  const unmount = await mount(true);
  session.user = { id: 'customer-one' };
  const savedCase = supportDetail(supportPayload(), messagesPayload(), caseId);
  const { messages } = savedCase;
  const caseRow = { ...savedCase };
  delete caseRow.messages;
  delete caseRow.moreMessages;
  const message = { ...messages[0], author: 'customer', reference: 'saved-reply', body: 'Reply' };
  let reads = 0;
  const keys = [];
  let caseReference = 'wrong-case';
  handler = async (url, init) => {
    if (init.method === 'POST') {
      if (String(url).endsWith('/messages')) {
        keys.push(init.headers['Idempotency-Key']);
        return Response.json({ data: { accepted: true, caseReference, message } }, { status: 201 });
      }
      return Response.json({ data: { accepted: true, supportCase: caseRow } }, { status: 201 });
    }
    reads++;
    return Response.json({ data: String(url).endsWith(caseId) ? { supportDetail: [savedCase] } : { support: [] } });
  };
  try {
    await act(async () => current.select('support'));
    await act(async () => assert.equal(await current.submitSupport('Question', 'Hello'), true));
    await act(async () => assert.equal(await current.submitSupport('Question', 'Hello'), true));
    assert.deepEqual(current.rows.map(row => row.reference), [caseId]);
    assert.equal(reads, 1);
    await act(async () => current.select('supportDetail', caseId));
    await act(async () => assert.equal(await current.submitSupport('', 'Reply', caseId), false));
    assert.deepEqual(current.support.messages, messages);
    caseReference = caseId;
    await act(async () => assert.equal(await current.submitSupport('', 'Reply', caseId), true));
    await act(async () => assert.equal(await current.submitSupport('', 'Reply', caseId), true));
    assert.equal(keys[0], keys[1]);
    assert.deepEqual(current.support.messages, [...messages, message]);
    assert.equal(reads, 2);
  } finally {
    await unmount();
  }
});
test('late support-write confirmation after logout never reports success to the new screen', async () => {
 const unmount=await mount(true);session.user={id:'own-user'};let resolve;
 handler=()=>new Promise(r=>{resolve=r;});let pending;
 await act(async()=>{pending=current.submitSupport('Question','Hello');});
 await act(async()=>current.logout());
 await act(async()=>{resolve(Response.json({data:{accepted:true}},{status:201}));assert.equal(await pending,false);});
 assert.equal(current.authenticated,false);await unmount();
});

test('support continuation appends and deduplicates pages without changing identity',async()=>{
 const unmount=await mount(true);let page=0;
 session.user = { id: 'support-list-owner' };
 const row=reference=>({reference,title:'Question',description:null,status:'received',createdAt:null,updatedAt:null});
 handler=async url=>{page++;if(page===2)assert.ok(url.endsWith('?cursor=opaque%2B%2F%3D'));return Response.json({data:{support:page===1?[row('one')]:[row('one'),row('two')]},page:{hasMore:page===1,nextCursor:page===1?'opaque+/=':null}});};
 await act(async()=>{await current.select('support');});assert.equal(current.nextCursor,'opaque+/=');
 await act(async()=>{await current.loadMore();});assert.deepEqual(current.rows.map(r=>r.reference),['one','two']);assert.equal(current.nextCursor,null);
 await unmount();
});

test('invoice continuation appends page two and removes the continuation at the end', async () => {
 const unmount = await mount(true);
 session.user = { id: 'invoice-list-owner' };
 const row = reference => ({ reference, number: reference, status: 'issued', amount: 10, currency: 'SEK', dueDate: null, paidAt: null });
 let page = 0;
 handler = async url => {
   page++;
   if (page === 2) assert.match(url, /invoices\?cursor=opaque%2B%2F%3D$/);
   return Response.json({ data: { invoices: [row(page === 1 ? 'invoice_one' : 'invoice_two')] },
     page: { hasMore: page === 1, nextCursor: page === 1 ? 'opaque+/=' : null } });
 };
 await act(async () => { await current.select('invoices'); });
 await act(async () => { await current.loadMore(); });
 assert.deepEqual(current.rows.map(row => row.reference), ['invoice_one', 'invoice_two']);
 assert.equal(current.nextCursor, null);
 await unmount();
});

test('overlapping invoice pages keep confirmed values until a scoped detail read resolves them', async () => {
  const unmount = await mount(true);
  session.user = { id: 'invoice-overlap-owner' };
  const checkStarted = Promise.withResolvers();
  const checkReply = Promise.withResolvers();
  const paid = { reference: invoiceId, number: '10001', status: 'paid', amount: 125, currency: 'SEK', dueDate: null, paidAt: '2026-11-30T12:00:00Z' };
  const older = { ...paid, status: 'issued', amount: 100 };
  delete older.paidAt;
  const other = { ...paid, reference: 'invoice_other', number: '10002' };
  const requests = [];
  let readingDetail = false;
  handler = async (target, options) => {
    assert.equal(options.headers.Authorization, 'Bearer remembered-token');
    const url = new URL(target);
    requests.push(`${url.pathname}${url.search}`);
    if (url.pathname.endsWith(`/${invoiceId}`)) {
      assert.equal(options.cache, readingDetail ? undefined : 'no-store');
      checkStarted.resolve();
      return readingDetail ? Response.json({ data: { invoiceDetail: [detail] } }) : checkReply.promise;
    }
    if (url.searchParams.get('cursor')) {
      return Response.json({ data: { invoices: [older, other] }, page: { hasMore: true, nextCursor: 'third-page' } });
    }
    return Response.json({ data: { invoices: [paid] }, page: { hasMore: true, nextCursor: 'second-page' } });
  };
  const detail = { ...invoiceDetail(invoicePayload(), invoiceId, []), status: 'credited', amount: -125 };
  try {
    await act(async () => current.select('invoices'));
    let more;
    await act(async () => { more = current.loadMore(); await checkStarted.promise; });
    assert.deepEqual(current.rows, [paid]);
    await act(async () => { checkReply.resolve(Response.json({ data: { invoiceDetail: [detail] } })); await more; });
    assert.equal(current.rows.length, 2);
    assert.equal(current.rows[0].status, 'credited');
    assert.equal(current.rows[0].amount, -125);
    assert.equal(current.nextCursor, 'third-page');
    readingDetail = true;
    await act(async () => current.select('invoiceDetail', invoiceId));
    await act(async () => current.select('invoices'));
    assert.equal(current.nextCursor, 'third-page');
    assert.equal(current.rows[1].reference, 'invoice_other');
    assert.deepEqual(requests.map(path => path.replace('/api/mobile/customer/', '')), [
      'invoices', 'invoices?cursor=second-page', `invoices/${invoiceId}`, `invoices/${invoiceId}`,
    ]);
  } finally { await unmount(); }
});

test('failed invoice revalidation keeps the previous payment and a different account starts its own list', async () => {
  const unmount = await mount(true);
  session.user = { id: 'invoice-list-a' };
  const paid = { reference: invoiceId, number: '10001', status: 'paid', amount: 125, currency: 'SEK', dueDate: null, paidAt: '2026-11-30T12:00:00Z' };
  const other = { ...paid, reference: 'invoice_account_b', number: '10002' };
  const list = (rows, nextCursor = null) => Response.json({ data: { invoices: rows }, page: { hasMore: nextCursor !== null, nextCursor } });
  let calls = 0;
  handler = async target => {
    const url = new URL(target);
    calls++;
    if (url.pathname.endsWith(`/${invoiceId}`)) return new Response(null, { status: 503 });
    if (session.user.id === 'invoice-list-b') return list([other]);
    if (url.searchParams.has('cursor')) return list([{ ...paid, status: 'issued', amount: 90, paidAt: null }]);
    return list([paid], 'second');
  };
  try {
    await act(async () => current.select('invoices'));
    await act(async () => current.loadMore());
    assert.deepEqual(current.rows, [paid]);
    assert.match(current.error, /Senast bekräftade uppgifter/);
    assert.equal(calls, 3);
    session.user = { id: 'invoice-list-b' };
    await act(async () => current.select('invoices'));
    assert.deepEqual(current.rows, [other]);
    assert.equal(calls, 4);
  } finally { await unmount(); }
});

test('all five extra views use the authenticated loader and clear on logout', async () => {
 const {extraRows}=await import('../lib/mobile/customerExtras.ts');
 const keys={profile:'customer_reference',notifications:'notification_reference',documents:'document_reference',powers:'power_of_attorney_reference',acceptances:'acceptance_reference'};
 const unmount=await mount(true);
 for(const [kind,key] of Object.entries(keys)) {
  handler=async (url,options)=>{assert.ok(url.endsWith(`/customer/${kind}`));assert.ok(options.headers.Authorization);return Response.json({data:{[kind]:extraRows(kind,{data:kind==='profile'?{[key]:'own'}:[{[key]:'own'}]})}});};
  await act(async()=>current.select(kind)); assert.equal(current.rows[0].reference,'own');
 }
 await act(async()=>current.logout());assert.equal(current.rows,null);await unmount();
});
test('general document opening uses the scoped endpoint and a URL-only external handoff', async () => {
 const unmount=await mount(true);let opened;
 handler=async(url)=>{assert.ok(url.endsWith('/customer/documents/owned-doc/open'));return Response.json({data:{customerDocument:[{reference:'owned-doc',url:'https://files.test/a'}]}});};
 await act(async()=>current.openDocument(null,'owned-doc',(...args)=>{opened=args;}));
 assert.deepEqual(opened,['https://files.test/a']);await unmount();
});

test('native customer loader operates against an independent backend without OPS',async()=>{
 const {createCustomerBackend}=await import('../packages/customer-backend/handler.mjs');
 const previous=process.env.EXPO_PUBLIC_CUSTOMER_API_PATH;
 const unmount=await mount(true);
 try{
  process.env.EXPO_PUBLIC_CUSTOMER_API_PATH='/customer/v1';
  const backend=createCustomerBackend({authenticate:async token=>{assert.equal(token,'remembered-token');return {subject:'independent-user',tenantId:'buyer',customerReference:'independent-customer'};},provider:{read:async(binding,{kind})=>{assert.equal(binding.tenantId,'buyer');assert.equal(kind,'profile');return {items:[{reference:binding.customerReference,name:'Own backend',email:null,phone:null,customerNumber:null,customerType:null,status:null}]};}}});
  handler=async(url,options)=>{assert.ok(url.includes('/customer/v1/profile'));return backend(new Request(url,options));};
  await act(async()=>current.select('profile'));assert.equal(current.rows[0].name,'Own backend');assert.equal(current.error,'');
  await act(async()=>current.logout());assert.equal(current.rows,null);
 }finally{if(previous===undefined)delete process.env.EXPO_PUBLIC_CUSTOMER_API_PATH;else process.env.EXPO_PUBLIC_CUSTOMER_API_PATH=previous;await unmount();}
});

test('phone change retains its retry key until confirmed and logout invalidates pending changes',async()=>{
 const unmount=await mount(true);session.user={id:'own-user'};const keys=[];let confirmed=false;
 handler=async(url,options)=>{assert.ok(url.endsWith('/customer/profile'));assert.deepEqual(JSON.parse(options.body),{phone:'0701234567'});keys.push(options.headers['Idempotency-Key']);return confirmed?Response.json({data:{accepted:true}}):new Response('',{status:503});};
 await act(async()=>{assert.equal(await current.updatePhone('0701234567'),false);});confirmed=true;
 await act(async()=>{assert.equal(await current.updatePhone('0701234567'),true);});assert.equal(keys[0],keys[1]);
 let resolve;handler=()=>new Promise(r=>resolve=r);let pending;
 await act(async()=>{pending=current.updatePhone('0707654321');});await act(async()=>current.logout());
 await act(async()=>{resolve(Response.json({data:{accepted:true}}));assert.equal(await pending,false);});assert.equal(current.rows,null);await unmount();
});
test('notification read changes its row only after a confirmed server timestamp',async()=>{
 const unmount=await mount(true);session.user={id:'own-user'};const reference='notification-own';
 handler=async()=>Response.json({data:{notifications:[{reference,title:'Title',message:'Message',severity:null,status:'unread',readAt:null,createdAt:null}]}});
 await act(async()=>current.select('notifications'));
 handler=async()=>Response.json({data:{accepted:true}});await act(async()=>{assert.equal(await current.markNotificationRead(reference),false);});assert.equal(current.rows[0].status,'unread');
 handler=async()=>Response.json({data:{accepted:true,readAt:'2026-11-06T12:00:00Z'}});await act(async()=>{assert.equal(await current.markNotificationRead(reference),true);});assert.equal(current.rows[0].status,'read');assert.equal(current.rows[0].readAt,'2026-11-06T12:00:00Z');await unmount();
});
test('notification read keeps retry identity when success lacks a trustworthy timestamp',async()=>{
 const unmount=await mount(true);session.user={id:'own-user'};const keys=[];let stamp=false;
 handler=async(_url,options)=>{keys.push(options.headers['Idempotency-Key']);return Response.json({data:{accepted:true,...(stamp?{readAt:'2026-11-06T12:00:00Z'}:{})}});};
 await act(async()=>{assert.equal(await current.markNotificationRead('notification-own'),false);});stamp=true;
 await act(async()=>{assert.equal(await current.markNotificationRead('notification-own'),true);});assert.equal(keys[0],keys[1]);await unmount();
});

test('another notification read leaves the first notification retry identity intact', async () => {
 const unmount = await mount(true);
 session.user = { id: 'durable-notifications' };
 const keys = [];
 handler = async (_url, init) => {
   keys.push(init.headers['Idempotency-Key']);
   return keys.length === 1 ? new Response(null, { status: 503 }) : Response.json({ data: { accepted: true, readAt: '2026-12-08T10:00:00Z' } });
 };
 await act(async () => assert.equal(await current.markNotificationRead('notification-a'), false));
 await act(async () => assert.equal(await current.markNotificationRead('notification-b'), true));
 await act(async () => assert.equal(await current.markNotificationRead('notification-a'), true));
 assert.notEqual(keys[0], keys[1]);
 assert.equal(keys[0], keys[2]);
 await unmount();
});

test('consumption request uses verified session and rejects late data after logout', async () => {
  const unmount=await mount(true);let resolve;
  handler=(url,init)=>{assert.equal(new URL(url).pathname,'/api/mobile/customer/consumption');assert.equal(init.headers.Authorization,'Bearer remembered-token');assert.equal(new URL(url).searchParams.get('facility'),'own-site');return new Promise(r=>{resolve=r;});};
  const controller=new AbortController();let pending;
  await act(async()=>{pending=current.readConsumption('consumption',{facility:'own-site'},controller.signal);});
  const rejected=assert.rejects(pending,/Cancelled/);
  await act(async()=>current.logout());
  await act(async()=>{resolve(Response.json({private:'late'}));await rejected;});
  assert.equal(current.authenticated,false);await unmount();
});
test('consumption expired auth clears private account state',async()=>{
  const unmount=await mount(true);handler=async()=>new Response('',{status:401});
  await act(async()=>{await assert.rejects(current.readConsumption('sites',{},new AbortController().signal),/Login required/);});
  assert.equal(current.authenticated,false);assert.equal(current.rows,null);assert.equal(session,null);await unmount();
});

for (const operation of ['document', 'phone', 'support', 'notification']) {
  for (const interruption of ['logout', 'background', 'unmount']) {
    test(`${operation} does not dispatch after ${interruption} during session lookup`, async () => {
      const unmount = await mount(true);
      const original = fixture.client.auth.getSession;
      const captured = { ...session, user: { id: 'own-user' } };
      let resolveSession;
      fixture.client.auth.getSession = () => new Promise(resolve => { resolveSession = resolve; });
      const before = fetchCalls;
      let pending;
      try {
        await act(async () => {
          pending = operation === 'document' ? current.openDocument(null, 'owned-doc', () => assert.fail('cancelled document opened'))
            : operation === 'phone' ? current.updatePhone('0701234567')
            : operation === 'support' ? current.submitSupport('Question', 'Hello')
            : current.markNotificationRead('owned-notification');
        });
        if (interruption === 'logout') await act(async () => current.logout());
        else if (interruption === 'unmount') await unmount();
        else await act(async () => {
          fixture.appState.currentState = 'background';
          for (const listener of listeners) listener('background');
        });
        await act(async () => { resolveSession({ data: { session: captured }, error: null }); await pending; });
        assert.equal(fetchCalls, before, 'cancelled operation must never reach the API');
      } finally {
        fixture.client.auth.getSession = original;
        if (interruption !== 'unmount') await unmount();
      }
    });
  }
}

test('inactive screens cannot initiate customer reads, document opens or writes', async () => {
  const unmount = await mount(true);
  await act(async () => {
    fixture.appState.currentState = 'background';
    for (const listener of listeners) listener('background');
  });
  const before = fetchCalls;
  await act(async () => {
    await current.select('profile');
    await current.openDocument(null, 'owned-doc', () => assert.fail('inactive document opened'));
    assert.equal(await current.updatePhone('0701234567'), false);
    assert.equal(await current.submitSupport('Question', 'Hello'), false);
    assert.equal(await current.markNotificationRead('owned-notification'), false);
  });
  assert.equal(fetchCalls, before);
  await unmount();
});

test('foreground restore waits for signout and failed signout stays blocked until retried', async () => {
  const unmount = await mount(true);
  const original = fixture.client.auth.signOut;
  fixture.savedLogout = { pending: async () => false, begin: async () => {}, finish: async () => { if (session) throw new Error('Secure storage unavailable'); } };
  let settle;
  let signOutCalls = 0;
  const setAppState = async state => act(async () => {
    fixture.appState.currentState = state;
    for (const listener of listeners) listener(state);
  });
  fixture.client.auth.signOut = () => {
    signOutCalls++;
    return new Promise(resolve => { settle = resolve; });
  };
  try {
    await act(async () => current.logout());
    await setAppState('background');
    await setAppState('active');
    assert.equal(refreshes, 1);
    assert.equal(fetchCalls, 1);
    await act(async () => settle({ error: new Error('offline') }));
    assert.equal(current.logoutFailed, true);
    await setAppState('background');
    await setAppState('active');
    await act(async () => current.login('customer@example.test', 'password'));
    assert.equal(fetchCalls, 1);
    assert.equal(current.rows, null);
    assert.equal(current.authenticated, false);
    assert.equal(signOutCalls, 1);
    fixture.client.auth.signOut = original;
    await act(async () => current.logout());
    assert.equal(current.logoutFailed, false);
    assert.equal(session, null);
  } finally {
    fixture.client.auth.signOut = original;
    delete fixture.savedLogout;
    await unmount();
  }
});

async function phone(t) {
  const names = { EXPO_PUBLIC_SUPABASE_URL: 'https://project.supabase.co', EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', EXPO_PUBLIC_CUSTOMER_API_URL: 'https://tenant.test' };
  const previous = Object.keys(names).map(name => [name, process.env[name]]);
  Object.assign(process.env, names);
  const { createClient } = await import('../apps/mobile/node_modules/@supabase/supabase-js/dist/index.mjs');
  const original = fixture.client;
  const state = { keys: new Map(), online: true, storage: true, revoked: 0, login: null };
  const store = action => async (...args) => { if (!state.storage) throw new Error('Secure storage unavailable'); return action(...args); };
  globalThis.__mobileAdapterFixture = {
    createClient: (url, key, options) => createClient(url, key, { ...options, auth: { ...options.auth, autoRefreshToken: false } }),
    get: store(name => state.keys.get(name) ?? null), set: store((name, value) => { state.keys.set(name, value); }), remove: store(name => { state.keys.delete(name); }),
  };
  const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, sub: 'customer-a' })).toString('base64url')}.c2ln`;
  let view;
  state.stop = async () => { if (view) await act(async () => view.unmount()); view = null; };
  state.settle = () => act(async () => new Promise(resolve => setTimeout(resolve, 20)));
  state.start = async () => {
    await state.stop();
    const { createAccountClient, savedLogout, cancelAccountAuth } = await import(`../apps/mobile/src/accountClient.ts?phone=${Math.random()}`);
    fixture.client = createAccountClient('phone');
    fixture.savedLogout = savedLogout(fixture.client);
    fixture.cancelAccountAuth = cancelAccountAuth;
    fixture.appState.currentState = 'active';
    await act(async () => { view = Renderer.create(React.createElement(Probe)); });
    await state.settle();
  };
  state.signIn = async (password = 'right') => { await act(async () => current.login('customer@example.test', password)); await state.settle(); };
  globalThis.fetch = async input => {
    const url = String(input);
    if (!state.online) throw new TypeError('Network request failed');
    if (url.includes('/logout')) { state.revoked++; return new Response(null, { status: 204 }); }
    if (url.includes('/token')) return state.login?.() ?? Response.json({ access_token: token, refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, user: { id: 'customer-a' } });
    return Response.json({ data: { contracts: [{ reference: 'customer-a-contract', name: null, status: null, startDate: null }] } });
  };
  t.after(async () => {
    state.storage = true;
    await state.stop();
    fixture.client = original;
    delete fixture.savedLogout; delete fixture.cancelAccountAuth; delete globalThis.__mobileAdapterFixture;
    for (const [name, value] of previous) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
  await state.start();
  return state;
}

test('logging out without network removes the session, and a restart never restores the customer', async t => {
  const device = await phone(t);
  await device.signIn();
  assert.equal(current.rows[0].reference, 'customer-a-contract');
  device.online = false;
  await act(async () => current.logout()); await device.settle();
  assert.deepEqual([current.logoutFailed, current.signedOut, current.error, device.keys.size], [false, true, '', 0]);
  device.online = true;
  await device.start();
  assert.deepEqual([current.authenticated, current.signedOut, current.rows], [false, true, null]);
  await device.signIn();
  await device.start();
  assert.equal(current.rows[0].reference, 'customer-a-contract', 'A new login survives a restart');
});

test('a logout interrupted or refused by secure storage is finished after a restart before any customer data', async t => {
  const device = await phone(t);
  await device.signIn();
  await fixture.savedLogout.begin();
  await device.start();
  assert.deepEqual([current.authenticated, current.signedOut, device.keys.size, device.revoked], [false, true, 0, 1]);

  await device.signIn();
  const remove = globalThis.__mobileAdapterFixture.remove;
  globalThis.__mobileAdapterFixture.remove = async () => { throw new Error('Secure storage unavailable'); };
  await act(async () => current.logout()); await device.settle();
  assert.equal(current.logoutFailed, true);
  assert.match(current.error, /Sessionen kunde inte rensas helt/);
  await device.start();
  assert.deepEqual([current.authenticated, current.signedOut, current.logoutFailed, current.rows], [false, false, true, null]);
  await device.signIn();
  assert.equal(current.authenticated, false, 'Login stays blocked until the old session is gone');
  globalThis.__mobileAdapterFixture.remove = remove;
  await act(async () => current.logout()); await device.settle();
  assert.deepEqual([current.logoutFailed, current.signedOut], [false, true]);
  assert.equal([...device.keys.keys()].some(name => name.includes('auth-token')), false);
  await device.start();
  assert.deepEqual([current.authenticated, current.signedOut], [false, true]);
});

test('unreadable secure storage at start never restores a session, not even on retry', async t => {
  const device = await phone(t);
  await device.signIn();
  await fixture.savedLogout.begin();
  const get = globalThis.__mobileAdapterFixture.get;
  globalThis.__mobileAdapterFixture.get = async (name, ...rest) => { if (name.includes('logout-pending')) throw new Error('Locked'); return get(name, ...rest); };
  await device.start();
  assert.deepEqual([current.authenticated, current.restore], [false, 'failed']);
  await act(async () => { await current.retry(); }); await device.settle();
  await act(async () => { await current.select('contracts'); });
  assert.deepEqual([current.authenticated, current.rows], [false, null]);
  globalThis.__mobileAdapterFixture.get = get;
  await act(async () => { await current.retry(); }); await device.settle();
  assert.deepEqual([current.authenticated, current.signedOut, device.keys.size], [false, true, 0]);
});

test('starting without a connection keeps the saved session and retries on request', async t => {
  const device = await phone(t);
  await device.signIn();
  const { refreshSession } = fixture.client.auth;
  await device.stop();
  fixture.client.auth.refreshSession = async () => ({ data: { session: null }, error: new AuthRetryableFetchError('Offline', 0) });
  let view;
  await act(async () => { view = Renderer.create(React.createElement(Probe)); }); await device.settle();
  try {
    assert.deepEqual([current.authenticated, current.signedOut, current.restore, current.rows], [false, false, 'failed', null]);
    fixture.client.auth.refreshSession = refreshSession.bind(fixture.client.auth);
    await act(async () => { await current.retry(); }); await device.settle();
    assert.deepEqual([current.authenticated, current.restore], [true, null]);
    assert.equal(current.rows[0].reference, 'customer-a-contract');
  } finally { await act(async () => view.unmount()); }
});

test('a refused login gets one message for every reason, separate from connection and service faults', async t => {
  const device = await phone(t);
  const attempt = async (login, online = true) => { device.login = login; device.online = online; await device.signIn('attempt'); return current.error; };
  const refused = 'Fel e-post eller lösenord. Försök igen.';
  for (const code of ['invalid_credentials', 'user_not_found', 'email_not_confirmed', 'user_banned']) {
    assert.equal(await attempt(() => Response.json({ code, message: code }, { status: 400 })), refused);
  }
  const busy = 'Inloggningen är tillfälligt otillgänglig. Försök igen om en stund.';
  assert.equal(await attempt(() => Response.json({ code: 'over_request_rate_limit', message: 'limit' }, { status: 429 })), busy);
  assert.equal(await attempt(() => Response.json({ code: 'unexpected_failure', message: 'fault' }, { status: 500 })), busy);
  assert.match(await attempt(null, false), /Kontrollera anslutningen/);
  assert.equal(await attempt(null), '');
  assert.equal(current.authenticated, true);
});

test('temporary Auth refresh failure keeps the saved session private and recoverable', async () => {
  const unmount = await mount(true);
  const originalRefresh = fixture.client.auth.refreshSession;
  const originalSignOut = fixture.client.auth.signOut;
  const changeState = async state => act(async () => {
    fixture.appState.currentState = state;
    for (const listener of listeners) listener(state);
  });
  let signOutCalls = 0;
  try {
    fixture.client.auth.signOut = async () => { signOutCalls++; return originalSignOut(); };
    fixture.client.auth.refreshSession = async () => ({ data: { session: null }, error: new AuthRetryableFetchError('Temporarily offline', 503) });
    const before = fetchCalls;
    await changeState('background'); await changeState('active');
    assert.equal(current.rows, null, 'Stale customer rows must remain hidden');
    assert.equal(fetchCalls, before, 'No customer fetch before successful session recovery');
    assert.equal(signOutCalls, 0, 'A temporary network failure must not sign out');
    assert.equal(session?.access_token, 'remembered-token', 'Persisted session remains available for retry');
    assert.equal(current.authenticated, true);
    assert.match(current.error, /Uppgifterna kunde inte hämtas/);
    fixture.client.auth.refreshSession = originalRefresh;
    await changeState('background'); await changeState('active');
    assert.equal(current.rows[0].reference, 'own-contract');
    assert.ok(fetchCalls > before, 'Reconnect must read customer data again');
    assert.equal(current.error, '');
  } finally {
    fixture.client.auth.refreshSession = originalRefresh;
    fixture.client.auth.signOut = originalSignOut;
    await unmount();
  }
});

test('definitively revoked Auth refresh clears the saved session and cannot restore customer data', async () => {
  const unmount = await mount(true);
  const originalRefresh = fixture.client.auth.refreshSession;
  const originalSignOut = fixture.client.auth.signOut;
  let signOutCalls = 0;
  try {
    fixture.client.auth.signOut = async () => { signOutCalls++; return originalSignOut(); };
    fixture.client.auth.refreshSession = async () => ({ data: { session: null }, error: new AuthApiError('Refresh revoked', 400, 'refresh_token_not_found') });
    const before = fetchCalls;
    await act(async () => { fixture.appState.currentState = 'background'; for (const listener of listeners) listener('background'); });
    await act(async () => { fixture.appState.currentState = 'active'; for (const listener of listeners) listener('active'); });
    assert.equal(current.authenticated, false); assert.equal(current.rows, null);
    assert.equal(session, null); assert.equal(signOutCalls, 1);
    fixture.client.auth.refreshSession = originalRefresh;
    await act(async () => current.retry());
    assert.equal(current.rows, null); assert.equal(current.authenticated, false);
    assert.equal(fetchCalls, before);
  } finally {
    fixture.client.auth.refreshSession = originalRefresh;
    fixture.client.auth.signOut = originalSignOut;
    await unmount();
  }
});


for (const operation of ['document','phone','support','notification','consumption']) {
 for (const temporary of [true,false]) test(`${operation} session lookup ${temporary?'preserves a retryable session':'clears a definitively invalid session'}`,async()=>{
  const unmount=await mount(true);session.user={id:'actor-b'};
  const originalGet=fixture.client.auth.getSession;const originalSignOut=fixture.client.auth.signOut;
  let signOutCalls=0,opened=false;
  try{
   fixture.client.auth.signOut=async()=>{signOutCalls++;return originalSignOut();};
   fixture.client.auth.getSession=async()=>({data:{session:null},error:temporary?new AuthRetryableFetchError('Offline',503):new AuthApiError('Revoked',400,'refresh_token_not_found')});
   const before=fetchCalls;
   await act(async()=>{
    if(operation==='document')await current.openDocument(null,'owned-doc',()=>{opened=true;});
    else if(operation==='phone')await current.updatePhone('0701234567');
    else if(operation==='support')await current.submitSupport('Question','Message');
    else if(operation==='notification')await current.markNotificationRead('owned-notification');
    else await assert.rejects(current.readConsumption('sites',{},new AbortController().signal));
   });
   assert.equal(fetchCalls,before,'An unvalidated session cannot issue customer requests');assert.equal(opened,false);
   assert.equal(current.rows,null,'Unvalidated customer details remain hidden');
   assert.equal(signOutCalls,temporary?0:1);assert.equal(current.authenticated,temporary);
   assert.equal(Boolean(session),temporary);
   fixture.client.auth.getSession=originalGet;
   await act(async()=>current.select('contracts'));
   if(temporary){assert.equal(current.rows[0].reference,'own-contract');assert.ok(fetchCalls>before);}
   else{assert.equal(current.rows,null);assert.equal(fetchCalls,before);}
  }finally{fixture.client.auth.getSession=originalGet;fixture.client.auth.signOut=originalSignOut;await unmount();}
 });
}

test('retryable session lookup retains the idempotency key for an uncertain write',async()=>{
 const unmount=await mount(true);session.user={id:'actor-b'};
 const originalGet=fixture.client.auth.getSession;const keys=[];
 try{
  handler=async(_url,init)=>{keys.push(init.headers['Idempotency-Key']);return keys.length===1?new Response('',{status:503}):Response.json({data:{accepted:true}});};
  await act(async()=>{assert.equal(await current.updatePhone('0701234567'),false);});
  fixture.client.auth.getSession=async()=>({data:{session:null},error:new AuthRetryableFetchError('Offline',503)});
  await act(async()=>{assert.equal(await current.updatePhone('0701234567'),false);});
  assert.equal(keys.length,1);assert.ok(session);
  fixture.client.auth.getSession=originalGet;
  await act(async()=>{assert.equal(await current.updatePhone('0701234567'),true);});
  assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
 }finally{fixture.client.auth.getSession=originalGet;await unmount();}
});

test('a stalled foreground Auth check times out without signing out or publishing its late result', async t => {
  const unmount=await mount(true);
  const original=fixture.client.auth.refreshSession;
  let settle;
  try {
    fixture.client.auth.refreshSession=()=>new Promise(resolve=>{settle=resolve;});
    t.mock.timers.enable({apis:['setTimeout']});
    await act(async()=>{fixture.appState.currentState='background';for(const listener of listeners)listener('background');});
    const before=fetchCalls;
    await act(async()=>{fixture.appState.currentState='active';for(const listener of listeners)listener('active');});
    assert.equal(current.busy,true);
    await act(async()=>t.mock.timers.tick(20000));
    assert.equal(current.busy,false,'Auth wait must share the bounded customer-request deadline');
    assert.match(current.error,/Uppgifterna kunde inte hämtas/);
    assert.equal(current.authenticated,true);assert.equal(current.rows,null);
    assert.equal(session.access_token,'remembered-token');assert.equal(fetchCalls,before);
    fixture.client.auth.refreshSession=original;
    let retry;
    await act(async()=>{retry=current.retry();});
    assert.equal(fetchCalls,before,'Retry waits for the previous SDK operation to settle');
    await act(async()=>{settle({data:{session:null},error:new AuthApiError('Old result',400,'refresh_token_not_found')});await retry;});
    assert.equal(current.rows[0].reference,'own-contract');assert.equal(current.authenticated,true);
    assert.equal(session.access_token,'remembered-token');assert.equal(current.rows[0].reference,'own-contract');
  } finally {
    fixture.client.auth.refreshSession=original;
    if(settle)await act(async()=>settle({data:{session},error:null}));
    t.mock.timers.reset();await unmount();
  }
});

for(const operation of ['document','phone','support','notification','consumption'])test(`${operation} stalled session validation is bounded and hides stale customer details`,async t=>{
 const unmount=await mount(true);const original=fixture.client.auth.getSession;let settle,pending,opened=false;
 const controller=new AbortController();
 try {
  fixture.client.auth.getSession=()=>new Promise(resolve=>{settle=resolve;});
  t.mock.timers.enable({apis:['setTimeout']});const before=fetchCalls;
  await act(async()=>{
   if(operation==='document')pending=current.openDocument(null,'owned-doc',()=>{opened=true;});
   else if(operation==='phone')pending=current.updatePhone('0701234567');
   else if(operation==='support')pending=current.submitSupport('Question','Message');
   else if(operation==='notification')pending=current.markNotificationRead('owned-notification');
   else pending=assert.rejects(current.readConsumption('sites',{},controller.signal));
  });
  await act(async()=>{if(operation==='consumption')controller.abort();else t.mock.timers.tick(20000);await pending;});
  assert.equal(current.busy,false);assert.equal(current.rows,null,'Unvalidated details must remain hidden');
  assert.equal(current.authenticated,true);assert.ok(session);assert.equal(fetchCalls,before);assert.equal(opened,false);
  await act(async()=>settle({data:{session},error:null}));assert.equal(fetchCalls,before);assert.equal(opened,false);
 }finally{fixture.client.auth.getSession=original;if(settle)await act(async()=>settle({data:{session},error:null}));t.mock.timers.reset();await unmount();}
});

test('explicit logout cannot be undone by the actual SDK finishing a delayed login',async()=>{
 const {createClient}=await import('../apps/mobile/node_modules/@supabase/supabase-js/dist/index.mjs');
 const originalClient=fixture.client;const stored=new Map();let settle;
 const sdk=createClient('https://project.supabase.co','sb_publishable_test',{auth:{persistSession:true,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'synthetic-delayed-login',storage:{getItem:async k=>stored.get(k)??null,setItem:async(k,v)=>{stored.set(k,v);},removeItem:async k=>{stored.delete(k);}}},global:{fetch:async url=>String(url).includes('/token')?new Promise(resolve=>{settle=resolve;}):new Response(null,{status:204})}});
 fixture.client=sdk;let unmount;
 try {
  unmount=await mount();let login;
  await act(async()=>{login=current.login('synthetic@example.test','synthetic');});
  assert.equal(typeof settle,'function');
  await act(async()=>current.logout());
  assert.equal(current.authenticated,false);
  const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600,sub:'00000000-0000-4000-8000-000000000001'})).toString('base64url')+'.synthetic';
  await act(async()=>{settle(Response.json({access_token:token,refresh_token:'synthetic-refresh',token_type:'bearer',expires_in:3600,user:{id:'00000000-0000-4000-8000-000000000001'}}));await login;await new Promise(resolve=>setImmediate(resolve));});
  assert.equal((await sdk.auth.getSession()).data.session,null,'A late SDK login must not recreate the explicitly logged-out session');
  assert.equal(current.authenticated,false);assert.equal(current.rows,null);
 }finally{sdk.auth.stopAutoRefresh();if(unmount)await unmount();fixture.client=originalClient;}
});

for(const operation of ['read','document','phone','support','notification','consumption'])for(const phase of ['response','body'])test(`${operation} discards an abort-ignoring late ${phase}`,async t=>{
 const unmount=await mount(true);session.user={id:'synthetic-actor'};
 const controller=new AbortController();let settle,pending,opened=false,result,settled=false;const keys=[];
 const body=operation==='document'?{data:{customerDocument:[{reference:'owned-doc',url:'https://files.example.test/owned'}]}}:operation==='read'||operation==='consumption'?{data:{contracts:[{reference:'late-contract',name:null,status:null,startDate:null}]}}:{data:{accepted:true,readAt:'2026-11-11T00:00:00Z'}};
 const response=()=>({ok:true,status:200,json:async()=>body});
 try {
  t.mock.timers.enable({apis:['setTimeout']});
  handler=async(_url,init)=>{keys.push(init.headers['Idempotency-Key']);return phase==='response'?new Promise(resolve=>{settle=resolve;}):{ok:true,status:200,json:()=>new Promise(resolve=>{settle=resolve;})};};
  await act(async()=>{
   if(operation==='read')pending=current.select('contracts');
   else if(operation==='document')pending=current.openDocument(null,'owned-doc',()=>{opened=true;});
   else if(operation==='phone')pending=current.updatePhone('0701234567');
   else if(operation==='support')pending=current.submitSupport('Question','Message');
   else if(operation==='notification')pending=current.markNotificationRead('owned-notification');
   else pending=assert.rejects(current.readConsumption('sites',{},controller.signal));
  });
  assert.equal(typeof settle,'function');
  void pending.then(value=>{result=value;settled=true;});
  await act(async()=>{if(operation==='consumption')controller.abort();else t.mock.timers.tick(20000);});
  assert.equal(settled,true,'A response or body that ignores abort must still leave the bounded caller wait');
  assert.equal(current.busy,false);assert.equal(opened,false);assert.equal(current.authenticated,true);
  if(operation!=='consumption')assert.equal(current.rows,null);
  if(['phone','support','notification'].includes(operation))assert.equal(result,false);
  await act(async()=>{settle(phase==='response'?response():body);await new Promise(resolve=>setImmediate(resolve));});
  assert.equal(opened,false);if(operation!=='consumption')assert.equal(current.rows,null);
  assert.equal(current.authenticated,true);
  if(['phone','support','notification'].includes(operation)){
   handler=async(_url,init)=>{keys.push(init.headers['Idempotency-Key']);return Response.json({data:{accepted:true,readAt:'2026-11-11T00:00:00Z'}});};
   await act(async()=>{if(operation==='phone')assert.equal(await current.updatePhone('0701234567'),true);else if(operation==='support')assert.equal(await current.submitSupport('Question','Message'),true);else assert.equal(await current.markNotificationRead('owned-notification'),true);});
   assert.equal(keys.length,2);assert.ok(keys[0]);assert.equal(keys[0],keys[1],'An uncertain accepted write retains its attempt key');
  }
 }finally{if(settle)await act(async()=>{settle(phase==='response'?response():body);await pending;});t.mock.timers.reset();await unmount();}
});

test('logout waits for an already started SDK secure-storage write before removing the session',async()=>{
 const {createClient}=await import('../apps/mobile/node_modules/@supabase/supabase-js/dist/index.mjs');
 const originalClient=fixture.client;const stored=new Map();const storageKey='synthetic-delayed-storage';let finishWrite;
 const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600,sub:'00000000-0000-4000-8000-000000000001'})).toString('base64url')+'.synthetic';
 const sdk=createClient('https://project.supabase.co','sb_publishable_test',{auth:{persistSession:true,autoRefreshToken:false,detectSessionInUrl:false,storageKey,storage:{getItem:async k=>stored.get(k)??null,setItem:async(k,v)=>{if(k===storageKey)await new Promise(resolve=>{finishWrite=resolve;});stored.set(k,v);},removeItem:async k=>{stored.delete(k);}}},global:{fetch:async url=>String(url).includes('/token')?Response.json({access_token:token,refresh_token:'synthetic-refresh',token_type:'bearer',expires_in:3600,user:{id:'00000000-0000-4000-8000-000000000001'}}):new Response(null,{status:204})}});
 fixture.client=sdk;let unmount;
 try{
  unmount=await mount();let login;
  await act(async()=>{login=current.login('synthetic@example.test','synthetic');});
  assert.equal(typeof finishWrite,'function');
  await act(async()=>current.logout());assert.equal(current.authenticated,false);
  await act(async()=>{finishWrite();await login;await new Promise(resolve=>setImmediate(resolve));});
  assert.equal((await sdk.auth.getSession()).data.session,null);assert.equal(stored.has(storageKey),false);
  assert.equal(current.authenticated,false);assert.equal(current.rows,null);
 }finally{sdk.auth.stopAutoRefresh();if(unmount)await unmount();fixture.client=originalClient;}
});

test('an unrelated profile write preserves the key for uncertain support delivery', async () => {
  const unmount = await mount(true);
  try {
    session.user = { id: 'synthetic-account' };
    const supportKeys = [];
    handler = async (url, init) => {
      if (String(url).endsWith('/profile')) return Response.json({ data: { accepted: true } });
      supportKeys.push(init.headers['Idempotency-Key']);
      return supportKeys.length === 1
        ? new Response(null, { status: 503 })
        : Response.json({ data: { accepted: true } });
    };
    await act(async () => { assert.equal(await current.submitSupport('Question', 'Message'), false); });
    await act(async () => { assert.equal(await current.updatePhone('0701234567'), true); });
    await act(async () => { assert.equal(await current.submitSupport('Question', 'Message'), true); });
    assert.equal(supportKeys.length, 2);
    assert.equal(supportKeys[0], supportKeys[1]);
  } finally {
    await unmount();
  }
});

test('a confirmed phone update refreshes the open profile exactly once', async () => {
  const unmount = await mount(true);
  try {
    session.user = { id: 'synthetic-account' };
    let writes = 0;
    let reads = 0;
    handler = async (_url, init) => {
      if (init.method === 'POST') {
        writes++;
        return Response.json({ data: { accepted: true, projectionPending: true } });
      }
      reads++;
      return Response.json({
        data: { profile: [{ reference: 'profile-synthetic', name: null, email: null, customerNumber: null, customerType: null, status: null, phone: writes ? '0707654321' : '0701234567' }] },
      });
    };
    await act(async () => current.select('profile'));
    assert.equal(current.rows[0].phone, '0701234567');
    await act(async () => assert.equal(await current.updatePhone('0707654321'), true));
    assert.equal(current.rows[0].phone, '0707654321');
    assert.equal(current.error, 'Telefonnumret sparades. Visningen på Mina sidor uppdateras.');
    assert.equal(reads, 2);
    assert.equal(writes, 1);

    handler = async (_url, init) => init.method === 'POST'
      ? Response.json({ data: { accepted: true } })
      : new Response(null, { status: 503 });
    await act(async () => assert.equal(await current.updatePhone('0701111111'), true));
    assert.equal(current.rows[0].phone, '0707654321');
    assert.equal(current.error, 'Telefonnumret sparades. Profilen kunde inte hämtas på nytt.');

    let releaseRead;
    handler = async (_url, init) => init.method === 'POST'
      ? Response.json({ data: { accepted: true } })
      : new Promise(resolve => { releaseRead = resolve; });
    let saving;
    await act(async () => { saving = current.updatePhone('0702222222'); });
    assert.equal(typeof releaseRead, 'function');
    await act(async () => current.logout());
    await act(async () => {
      releaseRead(Response.json({ data: { profile: [] } }));
      await saving;
    });
    assert.equal(current.rows, null);
  } finally {
    await unmount();
  }
});

test('a confirmed profile conflict needs a fresh read before the same number can start a new attempt', async () => {
  const unmount = await mount(true);
  try {
    session.user = { id: 'synthetic-account' };
    const keys = [];
    handler = async (_url, init) => {
      if (init.method !== 'POST') return Response.json({ data: { profile: [{
        reference: 'profile-synthetic', phone: '0707654321', name: null, email: null,
        customerNumber: null, customerType: null, status: null,
      }] } });
      keys.push(init.headers['Idempotency-Key']);
      if (keys.length === 1) return Response.json({ code: 'profile_version_conflict' }, { status: 409 });
      if (keys.length === 2) return new Response(null, { status: 503 });
      return Response.json({ data: { accepted: true } });
    };
    await act(async () => assert.equal(await current.updatePhone('0701234567'), false));
    await act(async () => assert.equal(await current.updatePhone('0701234567'), false));
    assert.equal(keys.length, 1);
    await act(async () => current.select('profile'));
    await act(async () => assert.equal(await current.updatePhone('0701234567'), false));
    await act(async () => assert.equal(await current.updatePhone('0701234567'), true));
    assert.equal(keys.length, 3);
    assert.notEqual(keys[1], keys[0]);
    assert.equal(keys[2], keys[1]);
  } finally {
    await unmount();
  }
});

test('consumption mode restores and signs in without requesting a hidden account list', async () => {
  for (const saved of [true, false]) {
    const unmount = await mount(saved, true);
    if (!saved) await act(async () => { await current.login('customer@example.test', 'password'); });
    assert.equal(current.authenticated, true);
    assert.equal(fetchCalls, 0);
    assert.equal(current.error, '');
    handler = async url => {
      assert.equal(new URL(url).pathname, '/api/mobile/customer/sites');
      return Response.json({ data: { sites: [] } });
    };
    const sites = await current.readConsumption('sites', {}, new AbortController().signal);
    assert.deepEqual(sites.data.sites, []);
    assert.equal(fetchCalls, 1);
    await unmount();
  }
});

test('switching to consumption clears a list error and returning reloads the selected list', async () => {
  const unmount = await mount(true);
  handler = async () => new Response(null, { status: 503 });
  await act(async () => { await current.retry(); });
  assert.match(current.error, /Uppgifterna kunde inte hämtas/);
  const failedCalls = fetchCalls;
  await unmount.showConsumption(true);
  assert.equal(current.authenticated, true);
  assert.equal(current.error, '');
  assert.equal(fetchCalls, failedCalls);
  handler = async url => {
    assert.equal(new URL(url).pathname, '/api/mobile/customer/contracts');
    return Response.json({ data: { contracts: [] } });
  };
  await unmount.showConsumption(false);
  assert.equal(fetchCalls, failedCalls + 1);
  assert.deepEqual(current.rows, []);
  await unmount();
});

test('consumption restores verified choices on foreground entry and clears them for another account', async () => {
  session = { access_token: 'first-token', user: { id: 'first-user' } };
  fixture.appState.currentState = 'active';
  const calls = [];
  let sites = ['one', 'two'];
  globalThis.fetch = async (url, init) => {
    const target = new URL(url);
    const token = init.headers.Authorization;
    if (target.pathname.endsWith('/sites')) {
      calls.push({ kind: 'sites', token });
      return Response.json({ data: { sites: sites.map(reference => ({ reference, address: reference, postalCode: null, city: null, facilityId: null, priceArea: null, status: null })) } });
    }
    assert.ok(target.pathname.endsWith('/consumption'));
    const selection = Object.fromEntries(target.searchParams);
    calls.push({ kind: 'consumption', token, ...selection });
    return Response.json({ data: { consumption: { ...selection, items: [], totalKwh: 0, complete: true } } });
  };
  function ConsumptionProbe() {
    const account = useCustomerAccount('test-brand', true);
    return account.active && account.authenticated ? React.createElement(ConsumptionPanel, {
      theme: gridexBrand.theme,
      read: account.readConsumption,
      initialPreference: account.consumptionPreference,
      onPreferenceChange: account.setConsumptionPreference,
    }) : null;
  }
  let view;
  const appState = value => act(async () => {
    fixture.appState.currentState = value;
    for (const listen of listeners) listen(value);
  });
  await act(async () => { view = Renderer.create(React.createElement(ConsumptionProbe)); });
  await act(async () => view.root.findAllByType('Pressable')[1].props.onPress());
  await act(async () => view.root.findAllByType('Pressable')[3].props.onPress());
  assert.equal(calls.at(-1).facility, 'two');
  assert.equal(calls.at(-1).from, consumptionPeriod(30).from);

  await appState('background');
  assert.equal(view.toJSON(), null);
  const beforeResume = calls.length;
  await appState('active');
  assert.deepEqual(calls.slice(beforeResume).map(call => call.kind), ['sites', 'consumption']);
  assert.equal(calls.at(-1).facility, 'two');
  assert.equal(calls.at(-1).from, consumptionPeriod(30).from);

  await appState('background');
  sites = ['one'];
  await appState('active');
  assert.equal(calls.at(-1).facility, 'one');
  assert.equal(calls.at(-1).from, consumptionPeriod(30).from);

  session = { access_token: 'second-token', user: { id: 'second-user' } };
  sites = ['three'];
  await act(async () => authListener('SIGNED_IN', session));
  assert.equal(calls.at(-1).token, 'Bearer second-token');
  assert.equal(calls.at(-1).facility, 'three');
  assert.equal(calls.at(-1).from, consumptionPeriod(7).from);
  await act(async () => view.unmount());
});

test('support retry resumes the failed third page and preserves earlier pages', async () => {
  const unmount = await mount(true);
  session.user = { id: 'support-retry-owner' };
  const requested = [];
  const row = reference => ({ reference, title: reference, description: null, status: 'received', createdAt: null, updatedAt: null });
  handler = async url => {
    const cursor = new URL(url).searchParams.get('cursor');
    requested.push(cursor);
    if (requested.length === 3) return new Response(null, { status: 503 });
    const [items, nextCursor] = cursor === null ? [[row('one')], 'second'] :
      cursor === 'second' ? [[row('two')], 'third'] : [[row('two'), row('three')], null];
    return Response.json({ data: { support: items }, page: { hasMore: Boolean(nextCursor), nextCursor } });
  };
  await act(async () => current.select('support'));
  await act(async () => current.loadMore());
  await act(async () => current.loadMore());
  assert.deepEqual(current.rows.map(item => item.reference), ['one', 'two']);
  assert.match(current.error, /Uppgifterna kunde inte hämtas/);
  await act(async () => current.retry());
  assert.deepEqual(requested, [null, 'second', 'third', 'third']);
  assert.deepEqual(current.rows.map(item => item.reference), ['one', 'two', 'three']);
  assert.equal(current.error, '');
  await unmount();
});

for (const phase of ['response', 'body']) {
  test(`switching customer views cancels a pending invoice ${phase}`, async () => {
    const unmount = await mount(true);
    const old = Promise.withResolvers();
    let oldSignal;
    handler = async (url, init) => {
      if (new URL(url).pathname.endsWith('/invoices')) {
        oldSignal = init.signal;
        return phase === 'response' ? old.promise : { ok: true, status: 200, json: () => old.promise };
      }
      assert.ok(new URL(url).pathname.endsWith('/profile'));
      return Response.json({ data: { profile: [] } });
    };
    let invoices;
    await act(async () => { invoices = current.switchView('invoices'); });
    assert.equal(current.busy, true);
    assert.equal(current.navigationBlocked, false);
    await act(async () => { await current.switchView('profile'); });
    assert.equal(oldSignal.aborted, true);
    assert.equal(current.resource, 'profile');
    assert.equal(current.busy, false);
    assert.deepEqual(current.rows, []);
    await act(async () => {
      const body = { data: { invoices: [{ reference: 'stale' }] } };
      old.resolve(phase === 'response' ? Response.json(body) : body);
      await invoices;
    });
    assert.deepEqual(current.rows, []);
    assert.equal(current.error, '');
    await unmount();
  });
}

test('view switching stays blocked during an account write', async () => {
  const unmount = await mount(true);
  session.user = { id: 'own-user' };
  const write = Promise.withResolvers();
  let signal;
  handler = (_url, init) => { signal = init.signal; return write.promise; };
  let pendingWrite;
  await act(async () => { pendingWrite = current.submitSupport('Question', 'Hello'); });
  const before = fetchCalls;
  assert.equal(current.navigationBlocked, true);
  await act(async () => { await current.switchView('profile'); });
  assert.equal(fetchCalls, before);
  assert.equal(signal.aborted, false);
  await act(async () => {
    write.resolve(Response.json({ data: { accepted: true } }, { status: 201 }));
    assert.equal(await pendingWrite, true);
  });
  await unmount();
});

test('the charging tab reads its scoped resource and keeps the login for an unlinked account', async () => {
  const subject = '11111111-1111-4111-8111-111111111111';
  const accountId = '22222222-2222-4222-8222-222222222222';
  const vehicleId = '33333333-3333-4333-8333-333333333333';
  const unmount = await mount(subject,true);
  try {
    assert.equal(fetchCalls,0);
    handler = async url => {
      assert.equal(new URL(url).pathname,'/api/mobile/customer/charging/overview');
      assert.equal(new URL(url).searchParams.get('account'),accountId);
      return Response.json({data:{charging:{
        accounts:[{id:accountId,name:'Laddkonto',kind:'personal'}],accountId,
        vehicles:[{id:vehicleId,plate:'TEST123',verified:true}],subscriptions:[],sessions:[],
        page:{hasMore:false,nextCursor:null},
      }}});
    };
    const signal = new AbortController().signal;
    assert.equal((await current.readCharging({account:accountId},signal)).data.vehicles[0].plate,'TEST123');
    handler = async () => Response.json({code:'charging_link_required'},{status:409});
    assert.deepEqual(await current.readCharging({},signal),{error:'link'});
    assert.equal(current.authenticated,true);
  } finally {
    await unmount();
  }
});

const chargingOrderAccount = '22222222-2222-4222-8222-222222222222';
const otherChargingOrderAccount = '33333333-3333-4333-8333-333333333333';

test('native invoice reads use the verified session and keep continuation account-scoped', async () => {
  const unmount = await mount('11111111-1111-4111-8111-111111111111');
  const account = chargingOrderAccount;
  const subscriptionId = '44444444-4444-4444-8444-444444444444';
  const invoice = { subscriptionId, month:'2026-10', invoiceNumber:'LADD-777', issuer:'Trafexa Nordic AB', status:'paid' };
  const cursor = `2026-10.${subscriptionId}`;
  const signal = new AbortController().signal;
  const data = (accountId, nextCursor) => ({accountId, items:[invoice], nextCursor});
  const requests = [];
  handler = async (target, init) => {
    const url = new URL(target);
    requests.push(Object.fromEntries(url.searchParams));
    assert.equal(url.pathname, '/api/mobile/customer/charging/invoices');
    assert.equal(init.headers.Authorization,'Bearer remembered-token');
    assert.equal(init.cache,'no-store');
    return Response.json({data:{charging:{...data(account, requests.length === 1 ? cursor : null), items:[{...invoice, pdfUrl:'https://example.test/hidden'}]}}});
  };
  try {
    assert.deepEqual(await current.readChargingInvoices({},signal),{data:data(account,cursor)});
    assert.deepEqual(await current.readChargingInvoices({account,cursor},signal),{data:data(account,null)});
    await assert.rejects(current.readChargingInvoices({cursor},signal), /Invalid charging invoice query/);
    assert.deepEqual(requests,[{},{account,cursor}]);
    handler = async () => Response.json({data:{charging:data(otherChargingOrderAccount,null)}});
    await assert.rejects(current.readChargingInvoices({account,cursor},signal), /Invalid charging invoice page/);
    handler = async () => Response.json({code:'charging_cursor_invalid'},{status:400});
    assert.deepEqual(await current.readChargingInvoices({account,cursor},signal),{error:'invalid_cursor'});
    assert.deepEqual(await current.readChargingInvoices({},signal),{error:'unavailable'});
    handler = async () => new Response(null,{status:403});
    assert.deepEqual(await current.readChargingInvoices({account,cursor},signal),{error:'denied'});
    assert.equal(current.authenticated,true);
  } finally { await unmount(); }
});

test('only the typed mobile overview error identifies an invalid scoped history cursor', async () => {
  const subject = '11111111-1111-4111-8111-111111111111';
  const unmount = await mount(subject,true);
  try {
    const query = {account:chargingOrderAccount,cursor:'history_page'};
    const signal = new AbortController().signal;
    handler = async (target,init) => {
      const url = new URL(target);
      assert.equal(url.pathname,'/api/mobile/customer/charging/overview');
      assert.deepEqual(Object.fromEntries(url.searchParams),query);
      assert.equal(init.cache,'no-store');
      return Response.json({code:'charging_cursor_invalid'},{status:400});
    };
    assert.deepEqual(await current.readCharging(query,signal),{error:'invalid_cursor'});

    handler = async () => Response.json({code:'charging_cursor_invalid'},{status:400});
    assert.deepEqual(await current.readCharging({account:query.account},signal),{error:'unavailable'});
    assert.deepEqual(await current.readCharging({cursor:query.cursor},signal),{error:'unavailable'});
    assert.deepEqual(await current.readChargingOrders(query,signal),{error:'unavailable'});
    handler = async () => Response.json({code:'charging_invalid_query'},{status:400});
    assert.deepEqual(await current.readCharging(query,signal),{error:'unavailable'});
    handler = async () => Response.json({code:'charging_cursor_invalid'},{status:503});
    assert.deepEqual(await current.readCharging(query,signal),{error:'unavailable'});

    const parsing = Promise.withResolvers(), problem = Promise.withResolvers(), cancelled = new AbortController();
    handler = async () => ({
      status:400,json:() => { parsing.resolve();return problem.promise; },
    });
    const aborted = assert.rejects(current.readCharging(query,cancelled.signal),/Cancelled/);
    await parsing.promise;
    cancelled.abort();
    problem.resolve({code:'charging_cursor_invalid'});
    await aborted;
    assert.equal(current.authenticated,true);
  } finally {
    await unmount();
  }
});
const chargingOrderId = '44444444-4444-4444-8444-444444444444';
const chargingOrderPage = (accountId, plate, nextCursor = null) => ({
  accountId,
  orders: [{
    accountId, id: chargingOrderId, vehicleId: null, plate, status: 'paid', createdAt: '2026-11-13T10:00:00.000Z',
  }],
  page: { hasMore: nextCursor !== null, nextCursor },
});

test('native charging order reads use the selected charging account and retain login for scoped refusals', async () => {
  const subject = '11111111-1111-4111-8111-111111111111';
  const unmount = await mount(subject, true);
  try {
    assert.equal(fetchCalls, 0);
    const query = { account: chargingOrderAccount, cursor: 'page_two' };
    const signal = new AbortController().signal;
    handler = async (target, init) => {
      const url = new URL(target);
      assert.equal(url.pathname, '/api/mobile/customer/charging/orders');
      assert.deepEqual(Object.fromEntries(url.searchParams), query);
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer remembered-token');
      assert.equal(init.cache, 'no-store');
      return Response.json({ data: { charging: chargingOrderPage(chargingOrderAccount, 'OWN123') } });
    };
    const result = await current.readChargingOrders(query, signal);
    assert.equal(result.data.orders[0].plate, 'OWN123');
    handler = async () => Response.json({ data: { charging: chargingOrderPage(otherChargingOrderAccount, 'ABC123') } });
    await assert.rejects(current.readChargingOrders(query, signal), /Invalid charging order account/);
    handler = async () => Response.json({ code: 'charging_access_denied' }, { status: 403 });
    assert.deepEqual(await current.readChargingOrders(query, signal), { error: 'denied' });
    handler = async () => Response.json({ code: 'charging_link_required' }, { status: 409 });
    assert.deepEqual(await current.readChargingOrders(query, signal), { error: 'link' });
    assert.equal(current.authenticated, true);

    handler = async () => Response.json({ error: 'Din inloggning behöver förnyas.' }, { status: 401 });
    await act(async () => {
      await assert.rejects(current.readChargingOrders(query, signal), /Login required/);
    });
    assert.equal(current.authenticated, false);
    assert.equal(session, null);
  } finally {
    await unmount();
  }
});

test('native charging order history is lazy, paginates on request and clears old rows before account changes or refusals', async () => {
  const pending = [], opened = [];
  const read = (query, signal) => new Promise(resolve => pending.push({ query, signal, resolve }));
  const openOrder = id => opened.push(id);
  const panel = account => React.createElement(ChargingOrdersPanel, { account, theme: gridexBrand.theme, read, openOrder });
  let view;
  const rendered = () => JSON.stringify(view.toJSON());
  const press = pattern => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node =>
      node.findAllByType('Text').some(text => pattern.test(String(text.props.children))));
    assert.ok(button, String(pattern));
    button.props.onPress();
  });
  try {
    await act(async () => { view = Renderer.create(panel(chargingOrderAccount)); });
    assert.equal(pending.length, 0);
    await press(/^Visa beställningar$/);
    assert.deepEqual(pending[0].query, { account: chargingOrderAccount });
    await act(async () => pending[0].resolve({ data: chargingOrderPage(chargingOrderAccount, 'OLD123', 'older_page') }));
    assert.match(rendered(), /OLD123.*Betald/);
    await press(/OLD123/);
    assert.deepEqual(opened, [chargingOrderId]);

    await press(/^Visa äldre beställningar$/);
    assert.deepEqual(pending[1].query, { account: chargingOrderAccount, cursor: 'older_page' });
    assert.doesNotMatch(rendered(), /OLD123/);
    await act(async () => view.update(panel(otherChargingOrderAccount)));
    assert.equal(pending[1].signal.aborted, true);
    assert.equal(pending.length, 2);
    await act(async () => pending[1].resolve({ data: chargingOrderPage(chargingOrderAccount, 'STALE123') }));
    assert.doesNotMatch(rendered(), /STALE123|OLD123/);

    await press(/^Visa beställningar$/);
    assert.deepEqual(pending[2].query, { account: otherChargingOrderAccount });
    await act(async () => pending[2].resolve({ data: chargingOrderPage(otherChargingOrderAccount, 'NEW123', 'denied_page') }));
    assert.match(rendered(), /NEW123/);
    await press(/^Visa äldre beställningar$/);
    await act(async () => pending[3].resolve({ error: 'denied' }));
    assert.match(rendered(), /Du har inte åtkomst/);
    assert.doesNotMatch(rendered(), /NEW123/);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('a native charging detail expires while it stays open and rechecks replaced links', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let expired, view;
  function ProbeLink({ deadline }) {
    expired = useChargingLinkExpired(deadline);
    return null;
  }
  try {
    await act(async () => { view = Renderer.create(React.createElement(ProbeLink, { deadline: 2000 })); });
    assert.equal(expired, false);
    await act(async () => t.mock.timers.tick(1000));
    assert.equal(expired, true);
    await act(async () => view.update(React.createElement(ProbeLink, { deadline: 3000 })));
    assert.equal(expired, false);
    await act(async () => view.update(React.createElement(ProbeLink, { deadline: 1000 })));
    assert.equal(expired, true);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

const activeChargeAccount = '22222222-2222-4222-8222-222222222222';
const activeChargeVehicle = '33333333-3333-4333-8333-333333333333';
const activeChargeDate = '2026-11-13T10:00:00.000Z';
const activeChargeId = number => `44444444-4444-4444-8444-${String(number).padStart(12, '0')}`;
const activeChargeOverview = {
  accounts: [{ id: activeChargeAccount, name: 'Laddkonto', kind: 'personal' }], accountId: activeChargeAccount,
  vehicles: [{ id: activeChargeVehicle, plate: 'HIST123', verified: true }], subscriptions: [],
  sessions: [], page: { hasMore: false, nextCursor: null },
};
const noOrderRead = async () => assert.fail('Opening the charging overview must leave order history lazy');
const noFleetRead = async () => assert.fail('The charging overview must leave fleet reads lazy');
const noHomeSettlementRead = async () => assert.fail('Opening the charging overview must leave home settlement reads lazy');

test('a denied charging account can be left through a fresh default read', async () => {
  const allowed = {id:activeChargeAccount,kind:'personal',name:'Mitt laddkonto'};
  const revoked = {id:otherChargingOrderAccount,kind:'business',name:'Gamla företaget'};
  const overview = {
    ...activeChargeOverview, accounts:[allowed,revoked], accountId:revoked.id,
    vehicles:[{id:activeChargeVehicle,plate:'GAMMAL123',verified:true}],
  };
  const received = [];
  const read = (query,signal) => new Promise(resolve => received.push({query,signal,resolve}));
  const result = () => JSON.stringify(view.toJSON());
  const press = label => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'button'
      && node.findAllByType('Text').some(text => text.props.children === label));
    assert.ok(button,label);
    button.props.onPress();
  });
  let view;
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel,{
      theme:gridexBrand.theme,read,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:noFleetRead,
      readFleetVehicleCosts:noFleetRead,readHomeSettlements:noHomeSettlementRead,
    })); });
    await act(async () => received[0].resolve({data:overview}));
    assert.match(result(),/Gamla företaget.*GAMMAL123/);
    await press(revoked.name);
    assert.deepEqual(received[1].query,{account:revoked.id});
    assert.doesNotMatch(result(),/Gamla företaget|GAMMAL123/);
    await act(async () => received[1].resolve({error:'denied'}));
    assert.match(result(),/Du har inte åtkomst.*Visa andra laddkonton/);
    assert.doesNotMatch(result(),/Gamla företaget|GAMMAL123/);
    assert.equal(received.length,2);

    await press('Visa andra laddkonton');
    assert.deepEqual(received[2].query,{});
    assert.doesNotMatch(result(),/Gamla företaget|GAMMAL123/);
    await act(async () => received[2].resolve({data:{...activeChargeOverview,accounts:[allowed]}}));
    assert.match(result(),/HIST123/);
    assert.doesNotMatch(result(),/Gamla företaget|GAMMAL123|Du har inte åtkomst/);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('native overview retries the same scope and starts invalid history on the same account', async () => {
  const defaultAccount = {id:activeChargeAccount,kind:'personal',name:'Mitt laddkonto'};
  const company = {id:otherChargingOrderAccount,kind:'business',name:'Företagets laddkonto'};
  const overview = {
    ...activeChargeOverview, accounts:[defaultAccount,company], accountId:company.id,
    vehicles:[{id:activeChargeVehicle,plate:'FLEET123',verified:true}],
    page:{hasMore:true,nextCursor:'older_history'},
  };
  const requests = [];
  const read = query => new Promise(resolve => requests.push({query,resolve}));
  const respond = (index,value) => act(async () => requests[index].resolve(value));
  const rendered = () => JSON.stringify(view.toJSON());
  const press = label => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'button'
      && node.findAllByType('Text').some(text => text.props.children === label));
    assert.ok(button,label);
    button.props.onPress();
  });
  let view;
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel,{
      theme:gridexBrand.theme,read,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:noFleetRead,
      readFleetVehicleCosts:noFleetRead,readHomeSettlements:noHomeSettlementRead,
    })); });
    await respond(0,{data:{...activeChargeOverview,accounts:overview.accounts}});
    await press(company.name);
    await respond(1,{error:'unavailable'});
    await press('Försök igen');
    assert.deepEqual(requests[2].query,{account:company.id});
    await respond(2,{data:overview});
    await press('Visa äldre laddningar');
    const history = {account:company.id,cursor:'older_history'};
    assert.deepEqual(requests[3].query,history);
    await respond(3,{error:'unavailable'});
    assert.match(rendered(),/Laddningen kan inte hämtas just nu/);
    assert.doesNotMatch(rendered(),/FLEET123|Visa första sidan av laddhistoriken/);
    await press('Försök igen');
    assert.deepEqual(requests[4].query,history);
    assert.doesNotMatch(rendered(),/FLEET123|Laddningen kan inte hämtas just nu/);
    await respond(4,{error:'invalid_cursor'});
    assert.match(rendered(),/Laddhistoriken har ändrats.*Visa första sidan av laddhistoriken/);
    assert.doesNotMatch(rendered(),/Försök igen|FLEET123/);
    assert.equal(requests.length,5);

    await press('Visa första sidan av laddhistoriken');
    assert.deepEqual(requests[5].query,{account:company.id});
    await respond(5,{data:overview});
    assert.match(rendered(),/FLEET123/);
    assert.doesNotMatch(rendered(),/Laddhistoriken har ändrats|HIST123/);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('native current charging uses the independent account-scoped list and preserves the history cursor on refresh', async () => {
  const statuses = ['pending', 'uncertain', 'charging', 'stopping'];
  const items = Array.from({ length: 25 }, (_, index) => ({
    id: activeChargeId(index), plate: `ACTIVE${index}`, vehicleId: activeChargeVehicle,
    status: statuses[index % statuses.length], createdAt: activeChargeDate,
  }));
  const terminal = { id: activeChargeId(26), vehicleId: activeChargeVehicle, status: 'completed', createdAt: activeChargeDate, energyWh: 12345, costIncludingVatMinor: 1724 };
  const unnamedActive = { id: activeChargeId(27), vehicleId: activeChargeVehicle, status: 'charging', createdAt: activeChargeDate, energyWh: null };
  const queries = [], opened = [];
  const read = async query => {
    queries.push(query);
    if (queries.length > 2) return { error: 'denied' };
    return { data: { ...activeChargeOverview, activeSessions: { items, hasMore: true },
      sessions: query.cursor ? [unnamedActive] : [terminal, unnamedActive],
      page: { hasMore: true, nextCursor: query.cursor ? 'third_page' : 'older_page' },
    } };
  };
  let view;
  const rendered = () => JSON.stringify(view.toJSON());
  const press = pattern => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node =>
      node.findAllByType('Text').some(text => pattern.test(String(text.props.children))));
    assert.ok(button, String(pattern));
    button.props.onPress();
  });
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel, {
      theme: gridexBrand.theme, read, readOrders: noOrderRead, readVehicles: noFleetRead, readFleetCosts: noFleetRead,
      readFleetVehicleCosts: noFleetRead, readHomeSettlements: noHomeSettlementRead,
      openSession: id => opened.push(id),
    })); });
    const initial = rendered();
    assert.match(initial, /Aktuell laddning.*ACTIVE0.*Start begärd.*ACTIVE1.*Status kontrolleras.*ACTIVE2.*Pågår.*ACTIVE3.*Stopp begärt.*Fler aktuella laddningar finns/);
    assert.match(initial, /Laddhistorik.*HIST123.*Slutförd · 12,345\s+kWh · 17,24\s+kr inkl\. moms/);
    assert.doesNotMatch(initial.slice(initial.indexOf('Laddhistorik')), /Pågår|ACTIVE/);
    await press(/ACTIVE2 · Pågår/);
    assert.deepEqual(opened, [activeChargeId(2)]);
    await press(/^Visa äldre laddningar$/);
    assert.match(rendered(), /Aktuell laddning.*ACTIVE0.*Laddhistorik.*Inga avslutade laddningar på den här sidan.*Visa äldre laddningar/);
    await press(/^Uppdatera laddning$/);
    assert.deepEqual(queries, [{}, { account: activeChargeAccount, cursor: 'older_page' }, { account: activeChargeAccount, cursor: 'older_page' }]);
    assert.match(rendered(), /Du har inte åtkomst/);
    assert.doesNotMatch(rendered(), /ACTIVE0|HIST123/);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('native charging history keeps the existing view when an older server omits active sessions', async () => {
  let view;
  const read = async () => ({ data: { ...activeChargeOverview, sessions: [{
    id: activeChargeId(1), vehicleId: activeChargeVehicle, status: 'charging', createdAt: activeChargeDate, energyWh: null,
  }] } });
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel, {
      theme: gridexBrand.theme, read, readOrders: noOrderRead, readVehicles: noFleetRead, readFleetCosts: noFleetRead,
      readFleetVehicleCosts: noFleetRead, readHomeSettlements: noHomeSettlementRead,
    })); });
    const rendered = JSON.stringify(view.toJSON());
    assert.match(rendered, /Laddhistorik.*HIST123.*Pågår/);
    assert.doesNotMatch(rendered, /Aktuell laddning|Uppdatera laddning|Visa alla bilar|Visa flottkostnader/);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

const fleetCostFixture = month => ({
  month, closedAt: '2026-12-10T12:00:00.000Z', documentCount: '9007199254740993',
  publicEnergyWh: '1234', publicCostExcludingVatMinor: '-9007199254740993', currency: 'SEK',
});
const fleetVehicleCostsFixture = (accountId, month) => ({
  accountId, month, nextCursor: null,
  items: [{ vehicleId:activeChargeVehicle,plate:'OWN123',documentCount:'1',publicEnergyWh:'1234',
    publicCostExcludingVatMinor:'123',weightedPublicCostExcludingVatMinorPerKwh:'100' }],
  unassigned: {documentCount:'12',publicEnergyWh:'0',publicCostExcludingVatMinor:'-9007199254740993',
    weightedPublicCostExcludingVatMinorPerKwh:null },
});
const fleetUnassignedRow = (month, index=1) => ({
  evidenceId:activeChargeId(index),revision:2,
  startsAt:String(Date.parse(month+'-18T10:00:00Z')),endsAt:String(Date.parse(month+'-18T11:00:00Z')),
  energyWh:'1234',publicCostExcludingVatMinor:'-82',
});

test('native fleet requests scope pagination to the selected charging account and reject mismatched results', async () => {
  const subject = '11111111-1111-4111-8111-111111111111';
  const unmount = await mount(subject, true);
  try {
    const calls = [];
    const vehicles = { accountId: chargingOrderAccount, items: [{ id: activeChargeVehicle, plate: 'OWN123', verified: true }], nextCursor: null };
    const fleetCosts = { accountId: chargingOrderAccount, items: [fleetCostFixture('2026-11')], nextCursor: null };
    const breakdown = fleetVehicleCostsFixture(chargingOrderAccount, '2026-11');
    const unassigned = {accountId:chargingOrderAccount,month:'2026-11',items:[fleetUnassignedRow('2026-11')],nextCursor:null};
    handler = async (target, init) => {
      const url = new URL(target);
      calls.push([url.pathname, Object.fromEntries(url.searchParams)]);
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer remembered-token');
      assert.equal(init.cache, 'no-store');
      const charging = url.pathname.endsWith('/vehicles') ? vehicles : url.pathname.endsWith('/vehicle-totals') ? breakdown
        : url.pathname.endsWith('/unassigned') ? unassigned : fleetCosts;
      return Response.json({ data: { charging } });
    };
    const account = chargingOrderAccount;
    const signal = new AbortController().signal;
    assert.deepEqual(await current.readChargingVehicles({ account, cursor: 'older_vehicles' }, signal), { data: vehicles });
    assert.deepEqual(await current.readChargingFleetCosts({ account, cursor: '2026-12' }, signal), { data: fleetCosts });
    const month = '2026-11';
    assert.deepEqual(await current.readChargingFleetVehicleCosts({ account, month, cursor: 'older_vehicles' }, signal), {data:breakdown});
    assert.deepEqual(await current.readChargingFleetUnassignedCosts({account,month,cursor:'older_evidence'},signal),{data:unassigned});
    await assert.rejects(current.readChargingFleetVehicleCosts({account, month:'2026/11'}, signal), /Invalid charging fleet cost period/);
    assert.deepEqual(calls, [
      ['/api/mobile/customer/charging/vehicles', { account, cursor: 'older_vehicles' }],
      ['/api/mobile/customer/charging/roaming-cost-periods', { account, cursor: '2026-12' }],
      ['/api/mobile/customer/charging/roaming-cost-periods/2026-11/vehicle-totals', { account, cursor: 'older_vehicles' }],
      ['/api/mobile/customer/charging/roaming-cost-periods/2026-11/unassigned', { account, cursor: 'older_evidence' }],
    ]);
    handler = async () => Response.json({ data: { charging: { ...fleetCosts, accountId: otherChargingOrderAccount } } });
    await assert.rejects(current.readChargingFleetCosts({ account }, signal), /Invalid charging fleet cost account/);
    for (const wrongScope of [{ accountId: otherChargingOrderAccount }, { month: '2026-10' }]) {
      handler = async () => Response.json({ data: { charging: { ...breakdown, ...wrongScope } } });
      await assert.rejects(current.readChargingFleetVehicleCosts({ account, month }, signal), /Invalid charging fleet cost scope/);
      handler = async () => Response.json({data:{charging:{...unassigned,...wrongScope}}});
      await assert.rejects(current.readChargingFleetUnassignedCosts({account,month},signal),/Invalid unassigned cost scope/);
    }
    handler = async () => Response.json({ code: 'charging_access_denied' }, { status: 403 });
    assert.deepEqual(await current.readChargingFleetCosts({ account }, signal), { error: 'denied' });
    assert.deepEqual(await current.readChargingFleetVehicleCosts({ account, month }, signal), { error: 'denied' });
    assert.deepEqual(await current.readChargingFleetUnassignedCosts({account,month},signal),{error:'denied'});
    assert.equal(current.authenticated, true);
  } finally {
    await unmount();
  }
});

test('native charging fleet paging keeps vehicle and cost views separate and retires account data on permission changes', async () => {
  const a = chargingOrderAccount, b = otherChargingOrderAccount;
  const accounts = [
    { id: a, kind: 'business', name: 'Företag A', canReadRoamingCostPeriods: true },
    { id: b, kind: 'business', name: 'Företag B', canReadRoamingCostPeriods: false },
  ];
  const read = async ({ account = a }) => ({ data: {
    ...activeChargeOverview, accounts, accountId: account, vehiclesHasMore: true,
    vehicles: [{ id: activeChargeVehicle, plate: account === a ? 'PREVIEWA' : 'PREVIEWB', verified: false }],
  } });
  const vehicles = [], costs = [];
  const pending = calls => (query, signal) => new Promise(resolve => calls.push({ query, signal, resolve }));
  let view;
  const rendered = () => view.root.findAllByType('Text').map(node => React.Children.toArray(node.props.children).join('')).join(' ');
  const press = pattern => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node =>
      node.findAllByType('Text').some(text => pattern.test(String(text.props.children))));
    assert.ok(button, String(pattern));
    button.props.onPress();
  });
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel, {
      theme: gridexBrand.theme, read, readOrders: noOrderRead, readVehicles: pending(vehicles), readFleetCosts: pending(costs),
      readFleetVehicleCosts: noFleetRead, readHomeSettlements: noHomeSettlementRead,
    })); });
    assert.deepEqual([vehicles.length, costs.length], [0, 0]);
    assert.match(rendered(), /PREVIEWA.*Väntar på verifiering/);

    await press(/^Visa alla bilar$/);
    assert.deepEqual(vehicles[0].query, { account: a });
    await act(async () => vehicles[0].resolve({ data: { accountId: a, items: Array.from({ length: 25 }, (_, index) => ({
      id: activeChargeId(index), plate: `OWN${index}`, verified: true,
    })), nextCursor: 'more_vehicles' } }));
    assert.match(rendered(), /OWN0.*Verifierad.*OWN24.*Visa fler bilar/);
    assert.doesNotMatch(rendered(), /PREVIEWA/);

    await press(/^Visa flottkostnader$/);
    assert.deepEqual(costs[0].query, { account: a });
    const periods = Array.from({ length: 25 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10 - index, 1));
      return fleetCostFixture(date.toISOString().slice(0, 7));
    });
    await act(async () => costs[0].resolve({ data: { accountId: a, items: periods, nextCursor: periods.at(-1).month } }));
    assert.match(rendered(), /Avslutade perioder för publik laddning.*2026-11.*9007199254740993 underlag.*−90\s071\s992\s547\s409,93\skr exkl\. moms.*1,234\skWh/);
    await press(/^Visa äldre perioder$/);
    assert.deepEqual(costs[1].query, { account: a, cursor: periods.at(-1).month });
    await act(async () => costs[1].resolve({ error: 'denied' }));
    assert.match(rendered(), /Du har inte åtkomst/);
    assert.doesNotMatch(rendered(), /9007199254740993|2026-11/);

    await press(/^Visa fler bilar$/);
    assert.deepEqual(vehicles[1].query, { account: a, cursor: 'more_vehicles' });
    await press(/^Företag B$/);
    assert.equal(vehicles[1].signal.aborted, true);
    await act(async () => vehicles[1].resolve({ data: { accountId: a, items: [{
      id: activeChargeVehicle, plate: 'STALEA', verified: true,
    }], nextCursor: null } }));
    assert.match(rendered(), /PREVIEWB.*Visa alla bilar/);
    assert.doesNotMatch(rendered(), /OWN0|STALEA|Visa flottkostnader/);
    assert.equal(costs.length, 2);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('native fleet vehicle breakdown is opened on demand, rechecks the period list on back and clears denied or stale details', async () => {
  const account = chargingOrderAccount, otherAccount = otherChargingOrderAccount, month = '2024-10';
  const accounts = [account, otherAccount].map((id, index) => ({
    id, kind: 'business', name: `Fleet ${index}`, canReadRoamingCostPeriods: true,
  }));
  const overview = async ({ account: selected = account }) => ({ data: { ...activeChargeOverview, accounts, accountId:selected } });
  const periods = [], details = [];
  const pending = calls => (query, signal) => new Promise(resolve => calls.push({ query, signal, resolve }));
  let view;
  const rendered = () => view.root.findAllByType('Text').map(node => React.Children.toArray(node.props.children).join('')).join(' ');
  const press = pattern => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node => pattern.test(node.props.accessibilityLabel ?? '') ||
      node.findAllByType('Text').some(text => pattern.test(String(text.props.children))));
    assert.ok(button, String(pattern));
    button.props.onPress();
  });
  const page = { accountId:account, items:[{...fleetCostFixture(month),vehicleTotalsAvailable:true},fleetCostFixture('2024-09')], nextCursor:null };
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel, {
      theme:gridexBrand.theme,read:overview,readOrders:noOrderRead,readVehicles:noFleetRead,
      readFleetCosts:pending(periods),readFleetVehicleCosts:pending(details),readHomeSettlements:noHomeSettlementRead,
    })); });
    assert.deepEqual([periods.length, details.length], [0, 0]);
    await press(/^Visa flottkostnader$/);
    const first = Array.from({ length: 25 }, (_, index) => fleetCostFixture(new Date(Date.UTC(2026, 10 - index, 1)).toISOString().slice(0, 7)));
    const cursor = first.at(-1).month;
    await act(async () => periods[0].resolve({ data: {accountId:account,items:first,nextCursor:cursor} }));
    await press(/^Visa äldre perioder$/);
    assert.deepEqual(periods[1].query, { account, cursor });
    await act(async () => periods[1].resolve({ data: page }));
    assert.equal(details.length, 0);
    assert.deepEqual(view.root.findAllByType('Pressable').map(node => node.props.accessibilityLabel)
      .filter(label => label?.startsWith('Visa fordonsfördelning')), [`Visa fordonsfördelning för ${month}`]);

    await press(/^Visa fordonsfördelning för 2024-10$/);
    assert.deepEqual(details[0].query, { account, month });
    const breakdown = fleetVehicleCostsFixture(account, month);
    await act(async () => details[0].resolve({ data: { ...breakdown, nextCursor:'vehicle_page_two',
      items:Array.from({ length:25 }, (_, index) => ({ ...breakdown.items[0],vehicleId:activeChargeId(index),plate:index ? `OWN${index}` : null })),
    } }));
    assert.match(rendered(), /Fordonsfördelning 2024-10.*Oallokerat.*12 underlag.*−90\s071\s992\s547\s409,93\skr exkl\. moms.*Vägt snittpris saknas/);
    assert.match(rendered(), /Registreringsnummer saknas.*1,234\skWh.*1,23\skr exkl\. moms.*Vägt snittpris 1,00\skr\/kWh exkl\. moms/);
    await press(/^Visa fler fordon$/);
    assert.deepEqual(details[1].query, { account, month, cursor: 'vehicle_page_two' });
    await act(async () => details[1].resolve({ error:'denied' }));
    assert.match(rendered(), /Du har inte åtkomst/);
    assert.doesNotMatch(rendered(), /Oallokerat|OWN24/);

    await press(/^Tillbaka till kostnadsperioderna$/);
    assert.deepEqual(periods[2].query, { account, cursor });
    assert.doesNotMatch(rendered(), /2024-10|OWN24/);
    await act(async () => periods[2].resolve({ data:page }));
    await press(/^Visa fordonsfördelning för 2024-10$/);
    await press(/^Fleet 1$/);
    assert.equal(details[2].signal.aborted, true);
    await act(async () => details[2].resolve({ data:breakdown }));
    assert.match(rendered(), /Fleet 1.*Visa flottkostnader/);
    assert.doesNotMatch(rendered(), /Fordonsfördelning|Oallokerat|OWN123/);
    assert.equal(periods.length, 3);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('native fleet unassigned details use the selected period, retry the same page and clear after revoked access', async () => {
  const account = chargingOrderAccount, month = '2024-10', evidence = fleetUnassignedRow(month);
  const company = {id:account,kind:'business',name:'Fleet',canReadRoamingCostPeriods:true};
  const overviewQueries = [];
  const overview = async query => {
    overviewQueries.push(query);
    return {data:{...activeChargeOverview,accounts:[company],accountId:account}};
  };
  const details = [];
  const unassigned = [];
  const queued = bucket => (query,signal) => new Promise(resolve => bucket.push({query,signal,resolve}));
  const costs = async () => ({data:{accountId:account,items:[{...fleetCostFixture(month),vehicleTotalsAvailable:true}],nextCursor:null}});
  let view;
  const rendered = () => view.root.findAllByType('Text').map(node => React.Children.toArray(node.props.children).join('')).join(' ');
  const press = pattern => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node => pattern.test(node.props.accessibilityLabel ?? '') ||
      node.findAllByType('Text').some(text => pattern.test(String(text.props.children))));
    assert.ok(button,String(pattern));
    button.props.onPress();
  });
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel,{
      theme:gridexBrand.theme,read:overview,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:costs,
      readFleetVehicleCosts:queued(details),readFleetUnassignedCosts:queued(unassigned),readHomeSettlements:noHomeSettlementRead,
    })); });
    await press(/^Visa flottkostnader$/);
    await press(/^Visa fordonsfördelning för 2024-10$/);
    const vehicleCosts = fleetVehicleCostsFixture(account,month);
    await act(async () => details[0].resolve({data:vehicleCosts}));
    assert.doesNotMatch(rendered(),/Visa poster utan fordonskoppling/);
    await act(async () => { assert.equal(globalThis.__androidBack.at(-1)(), true); });
    await press(/^Visa fordonsfördelning för 2024-10$/);
    await act(async () => details[1].resolve({data:{...vehicleCosts,unassignedItemsAvailable:true}}));
    assert.equal(unassigned.length,0);
    await press(/^Visa poster utan fordonskoppling$/);
    assert.deepEqual(unassigned[0].query,{account,month});
    await act(async () => unassigned[0].resolve({data:{accountId:account,month,items:[evidence],nextCursor:'second_evidence'}}));
    assert.match(rendered(),/Laddposter utan fordonskoppling 2024-10.*−0,82\skr exkl\. moms.*revision 2/);
    assert.ok(rendered().includes(evidence.evidenceId));
    await press(/^Visa fler poster$/);
    assert.deepEqual(unassigned[1].query,{account,month,cursor:'second_evidence'});
    await act(async () => unassigned[1].resolve({error:'unavailable'}));
    await press(/^Försök hämta uppgifterna igen$/);
    assert.deepEqual(unassigned[2].query,{account,month,cursor:'second_evidence'});
    await act(async () => { assert.equal(globalThis.__androidBack.at(-1)(), true); });
    assert.equal(unassigned[2].signal.aborted,true);
    assert.deepEqual(details[2].query,{account,month});
    await act(async () => details[2].resolve({data:{...vehicleCosts,unassignedItemsAvailable:true}}));
    await press(/^Visa poster utan fordonskoppling$/);
    await act(async () => unassigned[3].resolve({error:'denied'}));
    assert.deepEqual(overviewQueries,[{},{account}]);
    assert.match(rendered(),/Laddkontot har lästs om/);
    assert.doesNotMatch(rendered(),/Laddposter utan fordonskoppling|Underlag.*revision 2/);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

const homeSettlementFixture = month => ({
  month,currency:'SEK',
  reimbursement:{status:'calculated',amountIncludingVatMinor:'0'},
  surcharge:{status:'pending'},
});

test('native home settlement requests use private account and subscription scope and reject mismatched results', async () => {
  const subject = '11111111-1111-4111-8111-111111111111';
  const account = chargingOrderAccount, subscription = activeChargeId(1), cursor = '2026-11';
  const unmount = await mount(subject,true);
  try {
    const calls = [];
    const settlement = {accountId:account,subscriptionId:subscription,items:[homeSettlementFixture('2026-10')],nextCursor:null};
    handler = async (target,init) => {
      const url = new URL(target);
      calls.push([url.pathname,Object.fromEntries(url.searchParams)]);
      assert.equal(new Headers(init.headers).get('authorization'),'Bearer remembered-token');
      assert.equal(init.cache,'no-store');
      return Response.json({data:{charging:settlement}});
    };
    const signal = new AbortController().signal;
    const read = query => current.readChargingHomeSettlements({account,subscription,...query},signal);
    assert.deepEqual(await read({cursor}),{data:settlement});
    for (const invalid of [{account:'bad'},{subscription:'bad'},{cursor:'2026/11'}]) {
      await assert.rejects(read(invalid),/Invalid home settlement query/);
    }
    assert.deepEqual(calls,[['/api/mobile/customer/charging/home-settlements',{account,subscription,cursor}]]);
    for (const wrongScope of [{accountId:otherChargingOrderAccount},{subscriptionId:activeChargeId(2)}]) {
      handler = async () => Response.json({data:{charging:{...settlement,...wrongScope}}});
      await assert.rejects(read(),/Invalid home settlement scope/);
    }
    handler = async () => Response.json({code:'charging_access_denied'},{status:403});
    assert.deepEqual(await read(),{error:'denied'});
    assert.equal(current.authenticated,true);
  } finally {
    await unmount();
  }
});

test('native home settlement is opened by subscription and clears pages on denial, close and account change', async () => {
  const a = chargingOrderAccount, b = otherChargingOrderAccount;
  const accounts = [{id:a,kind:'personal',name:'Laddkonto A'},{id:b,kind:'personal',name:'Laddkonto B'}];
  const vehicles = [activeChargeVehicle,activeChargeId(20),activeChargeId(30)].map((id,index) => ({
    id,plate:`BIL${index + 1}`,verified:true,
  }));
  const subscriptions = vehicles.map(({id},index) => ({
    id:activeChargeId(index + 1),vehicleId:id,contract:'ended',billing:'paid',endsAt:'2026-10-10T00:00:00.000Z',
    ...(index < 2 ? {homeSettlementAvailable:true} : {}),
  }));
  const read = async ({account = a}) => ({data:{...activeChargeOverview,accountId:account,accounts,vehicles,
    subscriptions:account === a ? subscriptions : [subscriptions[2]],
  }});
  const reads = [];
  const readHomeSettlements = (query,signal) => new Promise(resolve => reads.push({query,signal,resolve}));
  const first = Array.from({length:25},(_,index) => homeSettlementFixture(new Date(Date.UTC(2026,10 - index,1)).toISOString().slice(0,7)));
  first[0].surcharge = {status:'calculated',amountExcludingVatMinor:'0',amountIncludingVatMinor:'0'};
  first[0].reimbursement = {status:'calculated',amountIncludingVatMinor:'-9007199254740993',energyWh:'1234'};
  first[2].surcharge = {status:'not_applicable'};
  const page = {accountId:a,subscriptionId:subscriptions[0].id,items:first,nextCursor:first.at(-1).month};
  let view;
  const rendered = () => view.root.findAllByType('Text').map(node => React.Children.toArray(node.props.children).join('')).join(' ');
  const press = label => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node => (node.props.accessibilityLabel ?? node.findByType('Text').props.children) === label);
    assert.ok(button,label);
    button.props.onPress();
  });
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel,{
      theme:gridexBrand.theme,read,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:noFleetRead,
      readFleetVehicleCosts:noFleetRead,readHomeSettlements,
    })); });
    assert.deepEqual(reads,[]);
    assert.deepEqual(view.root.findAllByType('Pressable').map(node => node.props.accessibilityLabel)
      .filter(label => label?.startsWith('Visa beräknat hemunderlag')),
    ['Visa beräknat hemunderlag för BIL1','Visa beräknat hemunderlag för BIL2']);
    await press('Visa beräknat hemunderlag för BIL1');
    assert.deepEqual(reads[0].query,{account:a,subscription:subscriptions[0].id});
    await act(async () => reads[0].resolve({data:page}));
    assert.match(rendered(),/Beräknat hemunderlag.*2026-11.*Beräknad hemmaersättning −90\s071\s992\s547\s409,93\skr inkl\. moms.*Energi 1,234\skWh/);
    assert.match(rendered(),/Beräknat energitillägg 0,00\skr exkl\. moms · 0,00\skr inkl\. moms.*Energitillägget beräknas\..*Energitillägg är inte tillämpligt\./);
    assert.equal(rendered().match(/Energi /g)?.length,1);
    await press('Visa äldre hemunderlag');
    assert.deepEqual(reads[1].query,{account:a,subscription:subscriptions[0].id,cursor:page.nextCursor});
    await act(async () => reads[1].resolve({error:'denied'}));
    assert.match(rendered(),/Du har inte åtkomst till hemunderlaget/);
    assert.doesNotMatch(rendered(),/547|Energitillägget beräknas/);
    await press('Stäng hemunderlaget');
    await press('Visa beräknat hemunderlag för BIL1');
    await press('Visa beräknat hemunderlag för BIL2');
    assert.equal(reads[2].signal.aborted,true);
    assert.deepEqual(reads[3].query,{account:a,subscription:subscriptions[1].id});
    await act(async () => {
      reads[2].resolve({data:page});
      reads[3].resolve({data:{...page,subscriptionId:subscriptions[1].id,items:[],nextCursor:null}});
    });
    assert.match(rendered(),/Inget beräknat hemunderlag kan visas för abonnemanget\./);
    assert.doesNotMatch(rendered(),/547/);
    await press('Visa beräknat hemunderlag för BIL1');
    await press('Laddkonto B');
    assert.equal(reads[4].signal.aborted,true);
    await act(async () => reads[4].resolve({data:page}));
    assert.doesNotMatch(rendered(),/beräknat hemunderlag|547/i);
    await press('Laddkonto A');
    assert.equal(reads.length,5);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('native subscriptions label requested and confirmed cancellation dates separately', async () => {
  const subscriptions = [
    { status:'pending',requestedAt:'2026-12-10T23:15:00.000Z',requestedEndAt:'2027-01-31T23:00:00.000Z' },
    { status:'confirmed',confirmedEndAt:'2027-02-02T00:00:00.000Z' },
    { status:'review_required',requestedAt:'2026-12-12T10:00:00.000Z' },
    undefined,
  ].map((cancellation,index) => ({
    id:activeChargeId(index),vehicleId:activeChargeVehicle,contract:'active',billing:'paid',
    endsAt:`2027-01-${20 + index}T00:00:00.000Z`,...(cancellation ? {cancellation} : {}),
  }));
  const read = async () => ({ data: { ...activeChargeOverview, subscriptions } });
  let view;
  try {
    await act(async () => { view = Renderer.create(React.createElement(ChargingPanel, {
      theme:gridexBrand.theme,read,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:noFleetRead,
      readFleetVehicleCosts:noFleetRead,readHomeSettlements:noHomeSettlementRead,
    })); });
    const text = view.root.findAllByType('Text').map(node => React.Children.toArray(node.props.children).join('')).join(' ');
    assert.match(text, /Uppsägningen är mottagen.*Begäran registrerad 2026-12-11 00:15.*Begärt slutdatum 2027-02-01 00:00/);
    assert.match(text, /Uppsägningen är bekräftad.*Bekräftat slutdatum 2027-02-02 01:00/);
    assert.doesNotMatch(text, /till 2027-01-21/);
    assert.match(text, /Uppsägningen stäms av.*Begäran registrerad 2026-12-12/);
    assert.match(text, /Aktivt · betalperiod till 2027-01-23/);
    assert.equal(text.match(/Bekräftat slutdatum/g)?.length, 1);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('native withdrawal shows recorded progress and a closed refund only in the order detail', async () => {
  const agreement = { name:'Laddabonnemang v5',amountMinor:'37500',currency:'SEK',termsVersion:'privat-2026-11-13-v5',
    acceptedAt:'2026-11-13T10:00:00.000Z',confirmedAt:'2026-11-14T10:00:00.000Z' };
  const withdrawal = { status:'closed',receivedAt:'2026-12-10T23:15:00.000Z',decidedAt:'2026-12-12T10:00:00.000Z',
    cancellationConfirmedAt:'2026-12-13T10:00:00.000Z',closedAt:'2026-12-14T10:00:00.000Z',refundedAmountMinor:'9007199254740993' };
  const reference = activeChargeId(32);
  const detail = (section,variant) => React.createElement(ChargingDetailPanel, {
    key:`${section}:${variant}`,theme:gridexBrand.theme,target:{section,reference},back:() => {},
    read:async () => ({ data:{
      accountId:activeChargeAccount,id:reference,vehicleId:activeChargeVehicle,plate:'HIST123',energyWh:null,
      status:section === 'laddorder' ? 'paid' : 'completed',createdAt:'2026-11-13T10:00:00.000Z',agreement,
      ...(variant === 'closed' ? {withdrawal} : variant === 'pending' ? {withdrawal:{status:'refund_pending',receivedAt:withdrawal.receivedAt}} : {}),
    } }),
  });
  let view;
  const rendered = () => view.root.findAllByType('Text').map(node => React.Children.toArray(node.props.children).join('')).join(' ');
  try {
    await act(async () => { view = Renderer.create(detail('laddorder','pending')); });
    assert.match(rendered(), /Ångerärende Återbetalning behandlas Mottaget 2026-12-11 00:15/);
    assert.doesNotMatch(rendered(), /Återbetalt belopp|Beslut registrerat|Ärendet avslutat/);
    await act(async () => view.update(detail('laddorder','closed')));
    assert.match(rendered(), /Ångerärende Avslutat.*Beslut registrerat 2026-12-12.*Avslut bekräftat 2026-12-13.*Ärendet avslutat 2026-12-14/);
    assert.match(rendered(), /Återbetalt belopp 90\s071\s992\s547\s409,93\skr/);
    assert.match(rendered(), /Avtalsuppgifter Laddabonnemang v5.*Läs godkända villkor \(PDF\)/);
    await act(async () => view.update(detail('laddorder','legacy')));
    assert.match(rendered(), /Avtalsuppgifter Laddabonnemang v5.*Läs godkända villkor \(PDF\)/);
    assert.doesNotMatch(rendered(), /Ångerärende|Återbetalt belopp/);
    await act(async () => view.update(detail('laddsession','closed')));
    assert.match(rendered(), /Laddsession Slutförd/);
    assert.doesNotMatch(rendered(), /Ångerärende|Återbetalt belopp|Avtalsuppgifter/);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});

test('repeated Swedish autumn hour and identical session minutes open distinct sessions', async () => {
  const opened = []
  const items = ['00:05','01:05','01:05'].map((hour,i)=>({
    id:activeChargeId(i),plate:'TEST123',vehicleId:activeChargeVehicle,status:'charging',createdAt:'2026-10-25T'+hour+':00Z',
  }))
  const read = async () => ({data:{...activeChargeOverview,activeSessions:{items,hasMore:false},sessions:[]}})
  let view
  await act(async () => { view = Renderer.create(React.createElement(ChargingPanel, {
    theme:gridexBrand.theme,read,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:noFleetRead,
    readFleetVehicleCosts:noFleetRead,readHomeSettlements:noHomeSettlementRead,openSession:id=>opened.push(id),
  })) })
  try {
    const buttons=view.root.findAllByType('Pressable').filter(b=>b.findAllByType('Text').some(t=>String(t.props.children).includes('TEST123')))
    const labels=buttons.map(b=>b.findByType('Text').children.join(''))
    assert.equal(new Set(labels).size,3)
    assert.match(labels[0],/02:05 GMT\+2/)
    assert.match(labels[1],/02:05 GMT\+1/)
    for(const button of buttons)await act(async()=>button.props.onPress())
    assert.deepEqual(opened,items.map(i=>i.id))
  }finally{await act(async()=>view.unmount())}
})

test('plan and order panels stay separate during refresh, history paging and account switch',async t=>{
  const before=process.env.EXPO_PUBLIC_GRIDEX_PLAN_PILOT
  process.env.EXPO_PUBLIC_GRIDEX_PLAN_PILOT='true'
  t.after(()=>{if(before===undefined)delete process.env.EXPO_PUBLIC_GRIDEX_PLAN_PILOT;else process.env.EXPO_PUBLIC_GRIDEX_PLAN_PILOT=before})
  const warnings=[]
  const report=console.error
  t.mock.method(console,'error',(...args)=>{warnings.push(args.join(' '));report(...args)})
  const accounts=[...activeChargeOverview.accounts,{id:otherChargingOrderAccount,name:'Annat konto',kind:'personal'}]
  const read=async({account=activeChargeAccount})=>({data:{...activeChargeOverview,accounts,accountId:account,
    vehicles:account===activeChargeAccount?activeChargeOverview.vehicles:[{id:activeChargeId(9),plate:'NYBIL',verified:true}],
    activeSessions:{items:[{id:activeChargeId(10),status:'charging',createdAt:activeChargeDate,plate:null}],hasMore:false},page:{hasMore:true,nextCursor:'next_page'}}})
  let view
  const tap=label=>act(async()=>view.root.findAllByType('Pressable').find(b=>b.findAllByType('Text').some(t=>t.children.join('')===label)).props.onPress())
  const text=()=>JSON.stringify(view.toJSON())
  try{
    await act(async()=>{view=Renderer.create(React.createElement(ChargingPanel,{
      theme:gridexBrand.theme,read,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:noFleetRead,
      readFleetVehicleCosts:noFleetRead,readHomeSettlements:noHomeSettlementRead,planEnergy:noFleetRead,
    }))})
    await tap('HIST123')
    assert.match(text(),/Hämta schema/)
    await tap('Visa äldre laddningar')
    await tap('Uppdatera laddning')
    await tap('Annat konto')
    assert.doesNotMatch(text(),/HIST123|Hämta schema/)
    await tap('NYBIL')
    assert.match(text(),/Hämta schema/)
    assert.doesNotMatch(warnings.join(' '),/same key|unique ["']?key/i)
  }finally{if(view)await act(async()=>view.unmount())}
})

test('zero reimbursement retains home energy, area and monthly reference independently of the credit',async()=>{
  const {homeSurchargeBasis,parseChargingHomeSettlements}=await import('../packages/mobile-foundation/src/chargingOverview.ts')
  const accountId=crypto.randomUUID(),subscriptionId=crypto.randomUUID()
  const surcharge={status:'calculated',amountExcludingVatMinor:'7500',amountIncludingVatMinor:'9375',area:'SE3',referenceMicroSekPerKwh:'1600000'}
  const read=patch=>parseChargingHomeSettlements({accountId,subscriptionId,nextCursor:null,items:[{month:'2026-10',currency:'SEK',
    reimbursement:{status:'calculated',amountIncludingVatMinor:'0',energyWh:'300000'},surcharge:{...surcharge,...patch}}]},accountId,subscriptionId).items[0]
  assert.equal(read({}).reimbursement.energyWh,'300000')
  assert.match(homeSurchargeBasis(read({}).surcharge),/SE3.*1,6 kr.*1,35 kr.*25 %/)
  for(const patch of [{area:'SE5'},{area:undefined},{referenceMicroSekPerKwh:'NaN'},{status:'pending'}])assert.throws(()=>read(patch))
})

test('charging preview opens terms without checkout and disappears on remote withdrawal',async()=>{
  const read=async()=>({data:activeChargeOverview})
  const product={name:'Gridex provpris',monthlyOre:166000,terms:'privat-v7',termsText:'Endast testvillkor',expiresAt:'2099-01-01T00:00:00Z'}
  const panel=offer=>React.createElement(ChargingPanel,{
    theme:gridexBrand.theme,read,readOrders:noOrderRead,readVehicles:noFleetRead,readFleetCosts:noFleetRead,
    readFleetVehicleCosts:noFleetRead,readHomeSettlements:noHomeSettlementRead,planEnergy:noFleetRead,
    modules:{planning:false,family:false,battery:false,independent:false,product:offer},
  })
  let view
  const text=()=>JSON.stringify(view.toJSON())
  try{
    await act(async()=>{view=Renderer.create(panel(product))})
    assert.match(text(),/1660,00/)
    assert.doesNotMatch(text(),/Endast testvillkor/)
    await act(async()=>view.root.findAllByType('Pressable').find(b=>b.findAllByType('Text').some(t=>t.children.join('')==='Läs laddvillkoren')).props.onPress())
    assert.match(text(),/Endast testvillkor/)
    await act(async()=>view.update(panel(undefined)))
    assert.doesNotMatch(text(),/Endast testvillkor|1660,00|Gridex provpris/)
  }finally{await act(async()=>view?.unmount())}
})

test('archive opens only the selected account’s verified PDF and removes the cache file even on failure', async () => {
  const {createHash} = await import('node:crypto');
  const bytes = Buffer.from('%PDF-1.7 synthetic');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const verification = 'archive:one';
  const entry = {reference:'own-poa', verification, digest, scope:'supplier_switch', status:'active',
    contractReference:null, facilityReference:null, archiveStatus:'archived_unverified'};
  const unmount = await mount('archive-customer');
  try {
    let calls = 0, shares = 0;
    handler = async (url, options) => {
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer remembered-token');
      if (url.endsWith('/archive')) return Response.json({data:{archive:[entry]}});
      assert.equal(url, 'https://tenant.test/api/mobile/customer/archive/archive%3Aone');
      calls++;
      return new Response(calls === 3 ? Buffer.from('different') : bytes, {headers:{
        'content-type':'application/pdf', 'x-gridex-verification-reference':verification, 'x-gridex-document-sha256':digest,
      }});
    };
    fixture.share = async (uri, options) => {
      assert.equal(uri, 'file:///cache/fullmakt-synthetic.pdf');
      assert.equal(options.mimeType, 'application/pdf');
      assert.deepEqual(Buffer.from(fixture.pdf), bytes);
      shares++;
      if (shares === 2) throw Error('Synthetic native error');
    };
    await act(async () => current.select('archive'));
    assert.equal(current.rows?.[0]?.reference, entry.reference);
    await act(async () => current.openArchive({...entry}));
    assert.equal(calls, 0);
    for (let turn = 1; turn <= 3; turn++) {
      await act(async () => current.openArchive(current.rows[0]));
      assert.equal(calls, turn);
      assert.equal(shares, Math.min(2, turn));
      assert.equal(fixture.pdf, null);
      assert.equal(Boolean(current.error), turn !== 1);
    }
    const previous = current.rows[0];
    session = {access_token:'other', user:{id:'another-account'}};
    await act(async () => current.openArchive(previous));
    assert.equal(calls, 3);
    assert.equal(shares, 2);
  } finally {
    await unmount();
    delete fixture.share;
    delete fixture.pdf;
  }
});

test('move-out binds the receipt to the current account, site and date', async () => {
  const unmount = await mount('move-owner')
  const date = '2028-03-05'
  handler = async () => Response.json({ data: { sites: [{ reference: 'home', address: 'Provvägen', postalCode: null, city: null, facilityId: null, priceArea: null, status: null }] } })
  await act(async () => { await current.select('sites') })
  let calls = 0
  handler = async (url, init) => {
    if (init.method !== 'POST') {
      assert.equal(url, 'https://tenant.test/api/mobile/customer/contracts')
      return Response.json({ data: { contracts: [] } })
    }
    calls++
    assert.equal(url, 'https://tenant.test/api/mobile/customer/move-out')
    assert.deepEqual(JSON.parse(init.body), { date, facilityReference: 'home' })
    assert.equal(init.headers.Authorization, 'Bearer remembered-token')
    assert.ok(init.headers['Idempotency-Key'])
    return Response.json({ data: { accepted: true, status: 'submitted', date, facilityReference: calls === 1 ? 'other' : 'home', reference: 'receipt-ok' } })
  }
  await act(async () => assert.equal(await current.submitMove(date, 'not-owned'), null))
  assert.equal(calls, 0)
  await act(async () => assert.equal(await current.submitMove(date, 'home'), null))
  await act(async () => assert.match(await current.submitMove(date, 'home'), /receipt-ok/))
  session.user.id = 'other-owner'
  await act(async () => assert.equal(await current.submitMove(date, 'home'), null))
  assert.equal(calls, 2)
  await unmount()
})

test('move-in form requires a valid date and opens only the configured checkout', async () => {
  const { CustomerMoveForm } = await import('../apps/mobile/src/CustomerMoveForm.tsx')
  const unmount = await mount('move-owner')
  const opened = []
  globalThis.__customerAppLinkFixture = { open: href => opened.push(href) }
  handler = async (url, init) => {
    assert.equal(url, 'https://tenant.test/api/mobile/customer/move-in')
    assert.deepEqual(JSON.parse(init.body), { date: '2028-03-05' })
    return Response.json({ data: { accepted: true, status: 'checkout_required', date: '2028-03-05', url: 'https://other.invalid' } })
  }
  let view
  await act(async () => { view = Renderer.create(React.createElement(CustomerMoveForm, { theme: gridexBrand.theme, submit: current.submitMove })) })
  await act(async () => view.root.findByType('Pressable').props.onPress())
  await act(async () => view.root.findByType('TextInput').props.onChangeText('2028-02-31'))
  assert.equal(view.root.findAllByType('Pressable')[1].props.disabled, true)
  await act(async () => view.root.findByType('TextInput').props.onChangeText('2028-03-05'))
  await act(async () => view.root.findAllByType('Pressable')[1].props.onPress())
  assert.deepEqual(opened, ['https://customer-web.test/teckna-avtal?inflytt=2028-03-05'])
  await act(async () => view.unmount())
  delete globalThis.__customerAppLinkFixture
  await unmount()
})
