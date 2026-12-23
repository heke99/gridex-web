import assert from 'node:assert/strict';
import test from 'node:test';
import React from '../apps/mobile/node_modules/react/index.js';
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';
import { invoiceDetail, supportDetail } from '../lib/mobile/customerDetails.ts';
import { invoiceId, caseId, invoicePayload, supportPayload, messagesPayload } from './mobile-detail-fixtures.mjs';
import {productionTermsEvidence,sandboxTermsEvidence} from './fixtures/charging-terms-evidence.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act } = Renderer;
const origin = 'https://links.fixture.invalid';
const chargingOrigin = 'https://charging-links.fixture.invalid';
const storage = new Map();
const linkListeners = new Set();
const stateListeners = new Set();
let initial, session, state, link, view, stub, requests;
const customer = id => ({ user: { id }, access_token: `session-for-${id}` });
const linkTo = (section, id) => `${origin}/app-lank/${section}${id ? `/${id}` : ''}`;
const appState = { currentState: 'active', addEventListener(_key, fn) { stateListeners.add(fn); return { remove: () => stateListeners.delete(fn) }; } };
globalThis.__customerAppLinkFixture = { storage, linking: {
  getInitialURL: async () => initial,
  addEventListener(_event, listener) { linkListeners.add(listener); return { remove: () => linkListeners.delete(listener) }; },
} };
globalThis.__mobileFixture = { appState, client: { auth: {
  getSession: async () => ({ data: { session }, error: null }),
  refreshSession: async () => ({ data: { session }, error: null }),
  signInWithPassword: async () => { session = customer('customer-a'); return { data: { session }, error: null }; },
  signOut: async () => { session = null; return {}; },
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  startAutoRefresh() {}, stopAutoRefresh() {},
} } };
const { useCustomerAppLinks } = await import('../apps/mobile/src/useCustomerAppLinks.ts');
const { useCustomerAccount } = await import('../apps/mobile/src/useCustomerAccount.ts');

function Probe() {
  link = useCustomerAppLinks(origin);
  state = useCustomerAccount('fixture', false, link);
  return null;
}
const key = 'gridex.app-link.links.fixture.invalid';
const baseData = (resource, rows) => Response.json({ data: { [resource]: rows } });
const contracts = () => baseData('contracts', [
  { reference: 'contract-other', name: 'Avtal 1', status: null, startDate: null },
  { reference: 'contract-selected', name: 'Avtal 2', status: null, startDate: null },
]);
const invoice = () => baseData('invoiceDetail', [invoiceDetail(invoicePayload(), invoiceId, [])]);
const support = () => baseData('supportDetail', [supportDetail(supportPayload(), messagesPayload(), caseId)]);
const restored = (account, url, expiresAt = Date.now() + 120_000) => storage.set(key, JSON.stringify({ account, url, expiresAt }));
const send = url => { for (const receive of linkListeners) receive({ url }); };
const switchAppState = value => { appState.currentState = value; for (const receive of stateListeners) receive(value); };

async function setup(t, initialUrl = null, account = null) {
  initial = initialUrl;
  session = account ? customer(account) : null;
  appState.currentState = 'active';
  storage.clear();
  requests = [];
  const fetch = globalThis.fetch;
  stub = async url => new URL(url).pathname.endsWith('/notifications') ? baseData('notifications', []) : contracts();
  globalThis.fetch = async (url, options) => {
    requests.push({ path: new URL(url).pathname, auth: new Headers(options.headers).get('authorization'), signal: options.signal });
    return stub(url, options);
  };
  t.after(async () => { if (view) await act(async () => view.unmount()); view = null; globalThis.fetch = fetch; });
}
const mount = () => act(async () => { view = Renderer.create(React.createElement(Probe)); });
async function mountApp(t) {
  for (const [name, value] of Object.entries({ EXPO_PUBLIC_APP_LINK_ORIGIN:origin, EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN:chargingOrigin })) {
    const previous = process.env[name];
    if (previous === value) continue;
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const { default: App } = await import('../apps/mobile/App.tsx');
  await act(async () => { view = Renderer.create(React.createElement(App)); });
}

test('cold link waits for login, binds through an interrupted read and opens only the new warm target', async t => {
  await setup(t, linkTo('faktura', invoiceId));
  await mount();
  assert.equal(state.authenticated, false);
  assert.equal(requests.length, 0);
  assert.equal(storage.has(key), false);
  let releaseInvoice;
  stub = async url => {
    if (url.endsWith(invoiceId)) return new Promise(resolve => { releaseInvoice = resolve; });
    if (url.endsWith(caseId)) return support();
    return contracts();
  };
  await act(async () => { await state.login('customer@example.invalid', 'synthetic-password'); });
  assert.equal(JSON.parse(storage.get(key)).account, 'customer-a');
  assert.equal(requests.at(-1).auth, 'Bearer session-for-customer-a');
  assert.equal(requests.at(-1).path.endsWith(invoiceId), true);
  const old = requests.at(-1);
  await act(async () => send(linkTo('support', caseId)));
  assert.equal(old.signal.aborted, true);
  assert.equal(state.support.reference, caseId);
  await act(async () => releaseInvoice(invoice()));
  assert.equal(state.invoice, null);
  assert.equal(link.pending, null);
  assert.equal(storage.has(key), false);
});

test('an app restart preserves the bound account and keeps a different account from reading the old target', async t => {
  const address = linkTo('faktura', invoiceId);
  let boot;
  await setup(t, new Promise(resolve => { boot = resolve; }), 'customer-b');
  restored('customer-a', address);
  await mount();
  await act(async () => { send(address); boot(address); });
  assert.equal(requests.every(({ path, auth }) => path.endsWith('/contracts') && auth === 'Bearer session-for-customer-b'), true);
  assert.equal(state.invoice, null);
  assert.match(state.linkNotice, /aktuella kundkontot/);
  assert.equal(storage.has(key), false);
});

test('a cold charging link waits for login and keeps its bound session away from a different account on restart', async t => {
  const chargingSession = '33333333-3333-4333-8333-333333333333';
  const address = `${chargingOrigin}/app-lank/laddsession/${chargingSession}`;
  const detailPath = `/api/mobile/customer/charging/sessions/${chargingSession}`;
  const plate = 'OWN123';
  await setup(t, address);
  stub = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://tenant.test');
    if (url.pathname === detailPath) {
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer session-for-customer-a');
      return Response.json({ data:{ charging:{ id:chargingSession, accountId:'11111111-1111-4111-8111-111111111111',
        vehicleId:'22222222-2222-4222-8222-222222222222', plate, status:'completed', createdAt:'2026-12-10T12:00:00.000Z', energyWh:12345, costIncludingVatMinor:1724 } } });
    }
    if (url.pathname === '/api/mobile/customer/contracts') return contracts();
    assert.fail(`Unexpected synthetic customer path: ${url.pathname}`);
  };

  const content = () => JSON.stringify(view.toJSON());
  const detailReads = () => requests.filter(({ path }) => path === detailPath);
  await mountApp(t);
  assert.match(content(), /Logga in för att öppna länken/);
  assert.doesNotMatch(content(), new RegExp(plate));
  assert.equal(detailReads().length, 0);
  assert.equal(storage.has(key), false);

  await act(async () => {
    const inputs = view.root.findAllByType('TextInput');
    inputs[0].props.onChangeText('customer@example.invalid');
    inputs[1].props.onChangeText('synthetic-password');
  });
  await act(async () => view.root.findAllByType('Pressable').find(node => node.props.testID === 'customer-login-submit').props.onPress());
  assert.match(content(), /Laddsession.*OWN123/);
  assert.match(content(), /12,345\s*kWh · 17,24\s*kr inkl\. moms/);
  assert.deepEqual(detailReads().map(({ auth }) => auth), ['Bearer session-for-customer-a']);
  const savedLink = JSON.parse(storage.get(key));
  assert.equal(savedLink.account, 'customer-a');
  assert.equal(savedLink.url, address);

  await act(async () => view.unmount());
  view = null;
  session = customer('customer-b');
  await mountApp(t);
  assert.match(content(), /Länken kunde inte öppnas för det aktuella kundkontot/);
  assert.doesNotMatch(content(), new RegExp(plate));
  assert.deepEqual(detailReads().map(({ auth }) => auth), ['Bearer session-for-customer-a']);
  assert.equal(JSON.parse(storage.get(key)).account, 'customer-a');
});

test('the native charging order shows only verified document evidence and the allowlisted production PDF', async t => {
  const accountId = '11111111-1111-4111-8111-111111111111';
  const productionId = '44444444-4444-4444-8444-444444444444';
  const sandboxId = '55555555-5555-4555-8555-555555555555';
  const invalidId = '66666666-6666-4666-8666-666666666666';
  const malformedId = '77777777-7777-4777-8777-777777777777';
  const orderLink = id => `${chargingOrigin}/app-lank/laddorder/${id}`;
  const productionVersion = 'privat-2026-11-13-v5';
  const documents = new Map([
    [productionId,{termsVersion:productionVersion,termsDocument:productionTermsEvidence}],
    [sandboxId,{termsVersion:'sandbox-private-2026-11-13-v5',termsDocument:sandboxTermsEvidence}],
    [invalidId,{termsVersion:productionVersion,termsDocument:{...productionTermsEvidence,sha256:'f'.repeat(64)}}],
    [malformedId,{termsVersion:productionVersion,termsDocument:{...productionTermsEvidence,path:'//outside.fixture.invalid/terms.pdf',sha256:'bad'}}],
  ]);
  const opened = [];
  const fixture = globalThis.__customerAppLinkFixture;
  await setup(t,orderLink(productionId),'customer-a');
  fixture.open = async url => { opened.push(url); };
  t.after(() => { delete fixture.open; });
  const at = '2026-12-10T12:00:00.000Z';
  stub = async url => {
    const path = new URL(url).pathname;
    const id = path.split('/').at(-1);
    if (path === '/api/mobile/customer/contracts') return contracts();
    assert.equal(path,`/api/mobile/customer/charging/orders/${id}`);
    assert.ok(documents.has(id));
    return Response.json({data:{charging:{accountId,id,vehicleId:null,plate:null,status:'paid',createdAt:at,
      agreement:{name:'Laddabonnemang',amountMinor:'37500',currency:'SEK',acceptedAt:at,...documents.get(id)},
    }}});
  };
  const text = () => JSON.stringify(view.toJSON());
  const pdfButton = () => view.root.findAllByType('Pressable').find(node =>
    node.props.accessibilityRole === 'link' && node.findAllByType('Text').some(item=>item.props.children === 'Läs godkända villkor (PDF)'));
  await mountApp(t);
  assert.match(text(),/Avtalsuppgifter.*Dokumentets SHA-256/);
  assert.ok(text().includes(productionTermsEvidence.sha256));
  await act(async () => pdfButton().props.onPress());
  assert.deepEqual(opened,['https://ladda.flexexa.com'+productionTermsEvidence.path]);

  await act(async () => send(orderLink(sandboxId)));
  assert.ok(text().includes(sandboxTermsEvidence.sha256));
  assert.equal(pdfButton(),undefined);
  for (const id of [invalidId,malformedId]) {
    await act(async () => send(orderLink(id)));
    assert.match(text(),/Avtalsuppgifter.*Laddabonnemang.*Accepterat av kunden/);
    assert.doesNotMatch(text(),/Dokumentets SHA-256|outside\.fixture\.invalid/);
    assert.ok(pdfButton());
  }
  assert.deepEqual(opened,['https://ladda.flexexa.com'+productionTermsEvidence.path]);
});

test('native order history and detail distinguish saved checkout failures without checkout actions', async t => {
  const accountId = '11111111-1111-4111-8111-111111111111';
  const at = '2026-12-10T12:00:00.000Z';
  const orders = [
    {status:'pending',checkoutFailure:'expired'},
    {status:'pending',checkoutFailure:'async_payment_failed'},
    {status:'pending',checkoutFailure:'unknown'},
    {status:'paid',checkoutFailure:'async_payment_failed'},
  ].map((order,index)=>({...order,accountId,id:`66666666-6666-4666-8666-00000000000${index}`,vehicleId:null,plate:null,createdAt:at,
    checkoutUrl:'https://payments.fixture.invalid/private',
  }));
  await setup(t,null,'customer-a');
  stub = async url => {
    const request = new URL(url);
    const path = request.pathname;
    if (path === '/api/mobile/customer/contracts') return contracts();
    if (path === '/api/mobile/customer/charging/overview') return Response.json({data:{charging:{
      accountId,accounts:[{id:accountId,name:'Laddkonto',kind:'personal'}],vehicles:[],subscriptions:[],sessions:[],
      page:{hasMore:false,nextCursor:null},
    }}});
    if (path === '/api/mobile/customer/charging/orders') {
      assert.equal(request.search,'?account='+accountId);
      return Response.json({data:{charging:{accountId,orders,page:{hasMore:false,nextCursor:null}}}});
    }
    const order = orders.find(item=>path === '/api/mobile/customer/charging/orders/'+item.id);
    assert.ok(order,path);
    return Response.json({data:{charging:order}});
  };
  await mountApp(t);
  const press = pattern => act(async () => {
    const button = view.root.findAllByType('Pressable').find(node=>
      node.findAllByType('Text').some(text=>pattern.test(String(text.props.children))));
    assert.ok(button,String(pattern));
    button.props.onPress();
  });
  const rendered = () => JSON.stringify(view.toJSON());
  await press(/^Laddning$/);
  await press(/^Visa beställningar$/);
  assert.match(rendered(),/Betalningslänken har gått ut.*Betalningen misslyckades.*Betalning behandlas.*Betald/);
  await press(/Betalningslänken har gått ut/);
  assert.match(rendered(),/Laddorder.*Betalningslänken har gått ut/);
  await act(async () => send(`${chargingOrigin}/app-lank/laddorder/${orders[1].id}`));
  assert.match(rendered(),/Laddorder.*Betalningen misslyckades/);
  await act(async () => send(`${chargingOrigin}/app-lank/laddorder/${orders[3].id}`));
  assert.match(rendered(),/Laddorder.*Betald/);
  assert.doesNotMatch(rendered(),/Betalningen misslyckades|payments\.fixture\.invalid/);
});

function setupChargingFallback(t, mobileConfig, open) {
  const fixture = globalThis.__customerAppLinkFixture;
  fixture.mobileConfig = mobileConfig;
  fixture.open = open;
  t.after(() => { delete fixture.mobileConfig; delete fixture.open; });
}

const chargingFallbackButton = () => view.root.findAllByType('Pressable').find(node =>
  node.props.accessibilityRole === 'link' && node.findAllByType('Text').some(text => text.props.children === 'Öppna Laddning på webben'));

test('a saved expired charging link uses the generic web fallback in a required update', async t => {
  const order = '44444444-4444-4444-8444-444444444444';
  const sessionId = '55555555-5555-4555-8555-555555555555';
  const opened = [];
  await setup(t);
  setupChargingFallback(t, {
    config:{charging:'available'},
    update:{status:'required',target:{version:'2.0.0',build:'100'},storeUrl:'https://testflight.apple.com/join/fixture'},
  }, async url => { opened.push(url); });
  restored('customer-a',`${chargingOrigin}/app-lank/laddorder/${order}`,Date.now()-1_000);
  await mountApp(t);
  assert.match(JSON.stringify(view.toJSON()), /Uppdatera Gridex-appen.*Länken har gått ut/);
  await act(async () => chargingFallbackButton().props.onPress());
  assert.deepEqual(opened,['https://customer-web.test/mina-sidor/laddning']);
  assert.equal(storage.has(key),false);

  await act(async () => send(`${chargingOrigin}/app-lank/laddsession/invalid`));
  assert.equal(chargingFallbackButton(),undefined);
  await act(async () => send(`${chargingOrigin}/app-lank/laddsession/${sessionId}`));
  assert.doesNotMatch(JSON.stringify(view.toJSON()),/Länken har gått ut/);
  await act(async () => chargingFallbackButton().props.onPress());
  assert.equal(opened[1],`https://customer-web.test/mina-sidor/laddning/sessioner/${sessionId}`);
  assert.equal(requests.length,0);
});

test('the disabled charging fallback ignores older callbacks and rechecks the deadline at the tap', async t => {
  const order = '66666666-6666-4666-8666-666666666666';
  const sessionId = '77777777-7777-4777-8777-777777777777';
  const address = `${chargingOrigin}/app-lank/laddorder/${order}`;
  const opened = [];
  const delayed = Promise.withResolvers();
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  await setup(t,address);
  setupChargingFallback(t,{config:{features:{contracts:'available',inbox:'available'}}},url=>{
    opened.push(url);
    return opened.length === 1 ? delayed.promise : Promise.resolve();
  });
  await mountApp(t);
  const pressOld = chargingFallbackButton().props.onPress;
  let firstOpen;
  await act(async () => { firstOpen = pressOld(); });
  assert.deepEqual(opened,[`https://customer-web.test/mina-sidor/laddning/ordrar/${order}`]);
  await act(async () => send(`${chargingOrigin}/app-lank/laddsession/${sessionId}`));
  const pressCurrent = chargingFallbackButton().props.onPress;
  await act(async () => {
    await pressOld();
    delayed.reject(new Error('Synthetic native browser failure'));
    await firstOpen;
  });
  assert.equal(opened.length,1);
  assert.doesNotMatch(JSON.stringify(view.toJSON()),/Mina sidor kunde inte öppnas/);
  now += 30*60_000;
  await act(async () => pressCurrent());
  assert.equal(opened[1],'https://customer-web.test/mina-sidor/laddning');
  assert.equal(chargingFallbackButton(),undefined);
  assert.equal(requests.length,0);
});

test('the mobile contract list keeps already loaded pages and stops a cursor cycle', async t => {
  await setup(t, null, 'customer-a');
  const pages = [];
  stub = async url => {
    const cursor = new URL(url).searchParams.get('cursor');
    pages.push(cursor);
    const row = {reference:cursor ?? 'first', name:'Avtal', status:null, startDate:null};
    return Response.json({data:{contracts:[row]},page:{hasMore:true,nextCursor:cursor==='a'?'b':'a'}});
  };
  await mount();
  await act(async () => state.loadMore());
  await act(async () => state.loadMore());
  assert.deepEqual(pages,[null,'a','b']);
  assert.deepEqual(state.rows.map(row => row.reference),['first','a','b']);
  assert.equal(state.nextCursor,null);
  assert.match(state.error,/Fler sidor/);
});

test('a contract link follows the account cursor past an empty page', async t => {
  await setup(t, null, 'customer-a');
  restored('customer-a', linkTo('avtal', 'contract-selected'));
  const cursors = [];
  stub = async url => {
    const cursor = new URL(url).searchParams.get('cursor');
    cursors.push(cursor);
    return cursor ? contracts() : Response.json({data:{contracts:[]},page:{hasMore:true,nextCursor:'older'}});
  };
  await mount();
  assert.deepEqual(cursors, [null, 'older'], JSON.stringify(requests.map(r=>r.path)));
  assert.deepEqual(state.rows.map(row => row.reference), ['contract-selected']);
  assert.equal(storage.has(key), false);
});

test('an exact matching agreement opens through a restored session, and expiry or a missing case opens inbox', async t => {
  await setup(t, null, 'customer-a');
  restored('customer-a', linkTo('avtal', 'contract-selected'));
  await mount();
  assert.deepEqual(state.rows.map(row => row.reference), ['contract-selected']);
  assert.equal(storage.has(key), false);
  await act(async () => switchAppState('background'));
  stub = async url => {
    if (url.endsWith(caseId)) return Response.json({ code: 'support_case_not_found' }, { status: 404 });
    if (url.endsWith('/notifications')) return baseData('notifications', []);
    return contracts();
  };
  await act(async () => send(linkTo('support', caseId)));
  assert.equal(state.active, false);
  await act(async () => switchAppState('active'));
  assert.equal(state.resource, 'notifications');
  assert.match(state.linkNotice, /Inkorgen visas/);
  assert.equal(link.pending, null);
  await act(async () => view.unmount());
  restored('customer-a', linkTo('faktura', invoiceId), Date.now() - 10_000);
  await mount();
  assert.equal(requests.some(({ path }) => path.endsWith(invoiceId)), false);
  assert.equal(state.resource, 'notifications');
  assert.deepEqual(state.rows, []);
});

test('a linked notification survives a missing target and overlapping older pages preserve the confirmed read time', async t => {
  await setup(t, linkTo('inkorg'), 'customer-a');
  const recent = { reference: 'notification_recent', title: 'Nyare', message: '', severity: null, status: 'unread', readAt: null, createdAt: null };
  const older = { ...recent, reference: 'notification_older', title: 'Äldre', entityType: 'invoice', entityId: invoiceId };
  const confirmedAt = '2026-12-08T11:00:00Z';
  const ids = [];
  stub = async (input, options) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/notifications/read')) {
      ids.push(new Headers(options.headers).get('idempotency-key'));
      return Response.json({ data: { accepted: true, reference: ids.length === 1 ? 'different-ref' : recent.reference, readAt: confirmedAt } });
    }
    if (url.pathname.endsWith('/notifications')) {
      const cursor = url.searchParams.get('cursor');
      return Response.json({ data: { notifications: cursor ? [recent, older] : [recent] },
        page: { hasMore: !cursor, nextCursor: cursor ? null : 'next-notifications' } });
    }
    if (url.pathname.endsWith(invoiceId)) return Response.json({ code: 'invoice_not_found' }, { status: 404 });
    return contracts();
  };
  await mount();
  assert.equal(state.resource, 'notifications');
  await act(async () => { assert.equal(await state.markNotificationRead(recent.reference), false); });
  assert.equal(state.rows[0].status, 'unread');
  await act(async () => { assert.equal(await state.markNotificationRead(recent.reference), true); });
  assert.equal(ids[0], ids[1]);
  await act(async () => { await state.loadMore(); });
  assert.deepEqual(state.rows.map(row => [row.reference, row.readAt]), [[recent.reference, confirmedAt], [older.reference, null]]);
  await act(async () => state.openNotificationTarget(state.rows[1]));
  assert.equal(state.resource, 'notifications');
  assert.match(state.linkNotice, /Inkorgen visas/);
  assert.deepEqual(state.rows.map(row => row.reference), [recent.reference, older.reference]);
  assert.equal(requests.filter(({ path }) => path.endsWith('/notifications')).length, 2);
});

const pressable = label => view.root.findAllByType('Pressable').find(node => node.findAllByType('Text').some(text => text.children.join('') === label));
const tap = label => act(async () => pressable(label).props.onPress());

test('a saved session without connection offers a retry instead of the login form', async t => {
  await setup(t, null, 'customer-a');
  const { auth } = globalThis.__mobileFixture.client;
  const refresh = auth.refreshSession;
  t.after(() => { auth.refreshSession = refresh; });
  let settle;
  auth.refreshSession = () => new Promise(resolve => { settle = resolve; });
  await mountApp(t);
  const content = () => JSON.stringify(view.toJSON());
  assert.match(content(), /Kontrollerar din inloggning/);
  assert.equal(view.root.findAllByType('TextInput').length, 0);
  const { AuthRetryableFetchError } = await import('../apps/mobile/node_modules/@supabase/supabase-js/dist/index.mjs');
  await act(async () => settle({ data: { session: null }, error: new AuthRetryableFetchError('Offline', 0) }));
  assert.match(content(), /Ingen anslutning just nu/);
  assert.doesNotMatch(content(), /Logga in på Mina sidor/);
  assert.equal(view.root.findAllByType('TextInput').length, 0);
  auth.refreshSession = refresh;
  await tap('Försök igen');
  assert.ok(pressable('Avtal'));
  assert.doesNotMatch(content(), /Ingen anslutning just nu/);
});

test('the e-mail stays after a refused login and is cleared on logout', async t => {
  await setup(t);
  const { auth } = globalThis.__mobileFixture.client;
  const signIn = auth.signInWithPassword;
  t.after(() => { auth.signInWithPassword = signIn; });
  const { AuthApiError } = await import('../apps/mobile/node_modules/@supabase/supabase-js/dist/index.mjs');
  await mountApp(t);
  const [email, password] = [0, 1].map(index => () => view.root.findAllByType('TextInput')[index]);
  const login = async () => {
    await act(async () => { email().props.onChangeText('customer@example.invalid'); password().props.onChangeText('synthetic-password'); });
    await tap('Logga in');
  };
  auth.signInWithPassword = async () => ({ data: { session: null }, error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') });
  await login();
  assert.match(JSON.stringify(view.toJSON()), /Fel e-post eller lösenord/);
  assert.deepEqual([email().props.value, password().props.value], ['customer@example.invalid', '']);
  auth.signInWithPassword = signIn;
  await login();
  await tap('Logga ut');
  assert.deepEqual([email().props.value, password().props.value], ['', '']);
});

test('Android back leaves an open detail for its list and is otherwise left to the system', async t => {
  await setup(t, linkTo('faktura', invoiceId), 'customer-a');
  stub = async url => {
    const path = new URL(url).pathname;
    return path.endsWith(invoiceId) ? invoice() : path.endsWith('/invoices') ? baseData('invoices', [])
      : path.endsWith(caseId) ? support() : path.endsWith('/support') ? baseData('support', []) : contracts();
  };
  await mountApp(t);
  const listeners = globalThis.__androidBack;
  const screen = name => assert.ok(view.root.findByProps({ testID: `customer-${name}-idle` }));
  for (const [detail, list] of [['invoiceDetail', 'invoices'], ['supportDetail', 'support']]) {
    if (detail === 'supportDetail') await act(async () => send(linkTo('support', caseId)));
    screen(detail);
    assert.equal(listeners.length, 1);
    await act(async () => assert.equal(listeners.at(-1)(), true));
    screen(list);
    assert.equal(listeners.length, 0);
  }
});

test('partner optimizer loads and previews a car without commerce, and drops the editor on a pause', async t => {
  await setup(t, null, 'customer-a');
  const { ChargingOptimizerApp } = await import('../apps/mobile/src/ChargingOptimizerApp.tsx');
  const { gridexBrand } = await import('../apps/mobile/brands/gridex.mjs');
  const brand = { ...gridexBrand, id:'partner-test', displayName:'Partner Demo', supportUrl:'https://partner.test/help' };
  const fixture = globalThis.__customerAppLinkFixture;
  const config = {charging:'available',chargingModules:{planning:true, independent:true, battery:true, family:true}};
  const opened = [];
  fixture.open = async url => opened.push(url);
  fixture.mobileConfig = {config};
  t.after(() => { delete fixture.mobileConfig; delete fixture.open; });
  const account='22222222-2222-4222-8222-222222222222';
  const vehicle='33333333-3333-4333-8333-333333333333';
  let energyAccess = 'plan';
  const actions = [];
  const rule = {days:[1,2],departure:'07:00',kw:6,goal:{unit:'kWh',amount:.5},tariff:{kind:'fixed',ore:112}};
  stub = (url, options) => {
    if (new URL(url).pathname.endsWith('/overview')) return Response.json({data:{charging:{
      accountId:account, accounts:[{id:account,name:'Demo',kind:'personal',energyAccess}],
      vehicles:[{id:vehicle,plate:'DEMO11',verified:true}],subscriptions:[],sessions:[],page:{hasMore:false,nextCursor:null},
    }}});
    const body = JSON.parse(options.body);
    actions.push(body);
    const from = Date.now(), deadline = from+900000;
    return Response.json({data:{charging:body.action==='load' ? {account,vehicle,version:1,rule} :
      {account,vehicle,deadline,required:.5,delivered:.5,missing:0,ready:from+300000,earliest:from+300000,
       execution:'not_dispatched',complete:true,cost:.56,projected:null,slots:[{from,to:deadline,kwh:.5,ore:112,cost:.56}]}}});
  };
  const render = () => React.createElement(ChargingOptimizerApp,{brand});
  const content = () => view.root.findAllByType('Text').map(node=>node.children.join('')).join(' ');
  await act(async () => { view = Renderer.create(render()); });
  assert.match(content(), /Partner Demo/);
  assert.doesNotMatch(content(),/Gridex|Laddhistorik|Abonnemang|Batteri|Elavtal/i);
  await tap('DEMO11');
  await tap('Hämta schema');
  const keyboardTools = view.root.findByType('InputAccessoryView');
  assert.equal(keyboardTools.props.nativeID,'gridex-keyboard-tools');
  assert.equal(view.root.findByProps({accessibilityLabel:'Mål (kWh)'}).props.inputAccessoryViewID,keyboardTools.props.nativeID);
  await tap('Visa förslag');
  assert.match(content(), /0,56 kr/);
  assert.deepEqual(actions.map(x=>[x.action,x.account,x.vehicle]),[['load',account,vehicle],['preview',account,vehicle]]);
  assert.deepEqual(actions[1].schedule,rule);
  assert.deepEqual(requests.map(x=>x.path),['overview','plan','plan'].map(path=>'/api/mobile/customer/charging/'+path));
  await tap('Kundservice');
  assert.deepEqual(opened,[brand.supportUrl]);
  fixture.mobileConfig = {config:null,verificationFailed:true};
  await act(async () => view.update(render()));
  assert.doesNotMatch(content(), /DEMO11|0,56 kr/);
  assert.ok(pressable('Logga ut'));
  energyAccess = 'none';
  fixture.mobileConfig = {config};
  await act(async () => view.update(render()));
  assert.match(content(), /inte aktiverad/);
  assert.doesNotMatch(content(), /DEMO11|Visa förslag/);
  assert.equal(requests.length,4);
});

test('company login, logo, support, account handoff, retry and logout stay with the selected company', async t => {
  await setup(t);
  const { ChargingOptimizerApp } = await import('../apps/mobile/src/ChargingOptimizerApp.tsx');
  const { companyOptimizerProfile } = await import('../scripts/export-mobile-app.mjs');
  const profile = (name,accountId) => companyOptimizerProfile({
    name,host:name+'.example',accountId,accent:'#54dbcc',logoUrl:'https://'+name+'.example/logo.png',
    supportUrl:'https://'+name+'.example/help',privacyUrl:'https://'+name+'.example/privacy',
  });
  const north = profile('norr','22222222-2222-4222-8222-222222222222');
  const south = profile('syd','33333333-3333-4333-8333-333333333333');
  const fixture = globalThis.__customerAppLinkFixture;
  const config = {charging:'available',chargingModules:{planning:true}};
  const opened = [], accounts = [];
  fixture.open = async url => opened.push(url);
  fixture.mobileConfig = {config};
  t.after(() => { delete fixture.mobileConfig; delete fixture.open; });
  let mode='unlinked';
  stub = url => {
    const accountId=new URL(url).searchParams.get('account');
    accounts.push(accountId);
    if (mode==='unlinked') return Response.json({},{status:409});
    if (mode==='denied') return Response.json({},{status:403});
    return Response.json({data:{charging:{
      accountId:mode==='wrong' ? north.scope.accountId : accountId,
      accounts:[north,south].map(({brand,scope})=>({id:scope.accountId,name:brand.displayName,kind:mode==='personal'?'personal':'business',energyAccess:'plan'})),
      vehicles:[{id:'44444444-4444-4444-8444-444444444444',plate:mode==='wrong'?'WRONG1':accountId===north.scope.accountId?'NOR111':'SYD222',verified:true}],
      subscriptions:[],sessions:[],page:{hasMore:false,nextCursor:null},
    }}});
  };
  const render = ({brand,scope}) => React.createElement(ChargingOptimizerApp,{brand,company:scope});
  const content = () => view.root.findAllByType('Text').map(node=>node.children.join('')).join(' ');
  const logo = () => view.root.findByType('Image');
  await act(async () => { view = Renderer.create(render(north)); });
  assert.equal(logo().props.source.uri,north.brand.logoUrl);
  assert.equal(requests.length,0);
  await tap('Glömt lösenord? Återställ på hemsidan');
  await tap('Kundservice');
  await tap('Integritetspolicy');
  assert.deepEqual(opened,['https://norr.example/auth/recovery',north.brand.supportUrl,north.brand.privacyUrl]);
  await act(async () => {
    view.root.findByProps({accessibilityLabel:'E-post'}).props.onChangeText('test@example.invalid');
    view.root.findByProps({accessibilityLabel:'Lösenord'}).props.onChangeText('synthetic-password');
  });
  await tap('Logga in');
  await tap('Kontrollera företagskontot');
  assert.equal(opened.at(-1),'https://norr.example/konto');
  mode='ok';
  await tap('Försök igen');
  assert.match(content(),/NOR111/);
  assert.doesNotMatch(content(),/Gridex|syd|SYD222|Laddkonton/i);
  assert.deepEqual(accounts,[north.scope.accountId,north.scope.accountId]);
  assert.ok(requests.every(r=>r.auth==='Bearer session-for-customer-a'));
  mode='denied';
  await act(async()=>view.update(render(south)));
  assert.equal(logo().props.source.uri,south.brand.logoUrl);
  assert.match(content(),/Kontakta företagets kundservice/);
  await tap('Kontrollera företagskontot');
  assert.equal(opened.at(-1),'https://syd.example/konto');
  assert.doesNotMatch(content(),/NOR111|norr|andra laddkonton/i);
  mode='wrong';
  await tap('Försök igen');
  assert.doesNotMatch(content(),/NOR111|norr|WRONG1/i);
  mode='personal';
  await tap('Försök igen');
  assert.match(content(),/Kontakta företagets kundservice/);
  assert.doesNotMatch(content(),/NOR111|norr|SYD222/i);
  mode='ok';
  await tap('Försök igen');
  assert.match(content(),/SYD222/);
  assert.deepEqual(accounts.slice(2),Array(4).fill(south.scope.accountId));
  await act(async()=>logo().props.onError());
  assert.equal(view.root.findAllByType('Image').length,0);
  assert.match(content(),/syd/);
  fixture.mobileConfig={config,update:{status:'required',storeUrl:'https://apps.apple.com/se/app/id12345678'}};
  await act(async()=>view.update(render(south)));
  assert.doesNotMatch(content(),/Gridex|SYD222|Laddkonton/i);
  await tap('Hämta uppdateringen');
  assert.equal(opened.at(-1),fixture.mobileConfig.update.storeUrl);
  await tap('Logga ut');
  assert.equal(session,null);
});
