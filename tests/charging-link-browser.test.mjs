import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBrowserSites } from './fixtures/gridex-link-browser-https.mjs';
import { seedFleetBrowserFixture, verifyFleetBrowserFixture } from './fixtures/gridex-link-browser-fleet.mjs';
import { cookieValue, fixtureSessionCookie, getPortalSession, withBrowserSession } from './fixtures/gridex-link-browser-session.mjs';

const webCheckout = fileURLToPath(new URL('../', import.meta.url));
const chargingRevision = process.env.CHARGING_FIXTURE_REVISION ?? '29e3fcf3d5aaff44b008dcc89e431c4edbf6b766';
const authOrigin = 'https://auth.fixture.invalid';
const chargeOrigin = 'https://charging-api.fixture.invalid';
const issuer = `${authOrigin}/auth/v1`;
const link = '/api/charging/link/';
const overview = '/mina-sidor/laddning';
const mobile = '/api/mobile/customer/charging/';
const portalCookie = 'fixture-portal-session';
const install = 'ios/preview/se.gridex.fixture/1.2.3/4/18.0';
const createdAt = '2026-12-10T12:00:00.000Z';
const localFetch = globalThis.fetch;
const planEnabled = process.env.CHARGING_FIXTURE_PLAN === 'true';
const fleetExportEnabled = process.env.CHARGING_FIXTURE_FLEET_EXPORT === 'true';
const breakdownEnabled = fleetExportEnabled || process.env.CHARGING_FIXTURE_FLEET_BREAKDOWN === 'true';
const fleetEnabled = breakdownEnabled || process.env.CHARGING_FIXTURE_FLEET === 'true';
const vehicleTotalsPath = /^roaming-cost-periods\/([^/]+)\/vehicle-totals$/;
const fleetPagePath = /^\/mina-sidor\/laddning\/flottkostnader(?:\/([^/]+))?$/;

const html = body => new Response(`<!doctype html><html lang="sv"><meta charset="utf-8"><title>Lokal laddpilot</title>${body}</html>`, {
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
});

async function listen(server) {
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  return `http://127.0.0.1:${server.address().port}`;
}

async function chargingSsr(t) {
  const { default: ts } = await import('typescript');
  const { renderToReadableStream } = await import('react-dom/server');
  const routes = new URL('../app/mina-sidor/laddning/', import.meta.url).href;
  const invoices = new URL('../app/dashboard/invoices/page.tsx', import.meta.url).href;
  const optimizer = new URL('../packages/charging-optimizer/', import.meta.url).href;
  const matches = url => url === invoices || url?.startsWith(routes) || url?.startsWith(optimizer);
  const sessionFixture = new URL('./fixtures/gridex-link-browser-session.mjs', import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (matches(context.parentURL)) {
        if (specifier === '@/lib/customerPortal/service') return { url:sessionFixture, shortCircuit:true };
        if (specifier === 'next/link' || specifier === 'next/navigation') return next(specifier + '.js', context);
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!matches(url) || !url.endsWith('.tsx')) return next(url, context);
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.ESNext },
      });
      return { format:'module', source:outputText, shortCircuit:true };
    },
  });
  t.after(() => hooks.deregister());
  return renderToReadableStream;
}

test('signed-in charging fallback follows the selected portal while account linking is paused', async t => {
  const renderToReadableStream = await chargingSsr(t);
  const {default:ChargingPage} = await import('../app/mina-sidor/laddning/page.tsx');
  const subject = randomUUID(), sessionId = randomUUID();
  const sessions = new Map([[sessionId,{user:{id:subject,email_confirmed_at:createdAt,is_anonymous:false}}]]);
  const settings = ['GRIDEX_CHARGING_LINK_ENABLED','GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN'];
  const previous = settings.map(name => process.env[name]);
  function set(name,value) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  t.after(() => settings.forEach((name,index) => set(name,previous[index])));
  set(settings[0],'false');
  t.mock.method(globalThis,'fetch',() => assert.fail('Paused account linking cannot call the charging API'));
  const request = new Request('https://gridex.fixture.invalid'+overview,{
    headers:{cookie:`${fixtureSessionCookie}=${sessionId}`},
  });
  for (const [configured,expected] of [
    [undefined,'https://ladda.flexexa.com/'],
    ['https://ladda.gridex.se','https://ladda.gridex.se/'],
    ['https://ladda.gridex.se.other.test','https://ladda.flexexa.com/'],
  ]) {
    set(settings[1],configured);
    const markup = await withBrowserSession(request,sessions,async () => {
      const content = await ChargingPage({searchParams:Promise.resolve({})});
      return new Response(await renderToReadableStream(content)).text();
    });
    assert.ok(markup.includes(`href="${expected}">laddportalen</a>`));
  }
});

async function loadFleetPages(t) {
  const renderToReadableStream = await chargingSsr(t);
  const { default: periodList } = await import('../app/mina-sidor/laddning/flottkostnader/page.tsx');
  const { default: periodDetails } = await import('../app/mina-sidor/laddning/flottkostnader/[month]/page.tsx');
  return async (url, month) => {
    const searchParams = Object.fromEntries([...new Set(url.searchParams.keys())].map(key => {
      const values = url.searchParams.getAll(key);
      return [key, values.length === 1 ? values[0] : values];
    }));
    const props = { searchParams:Promise.resolve(searchParams) };
    const trees = month ? await periodDetails({ ...props, params:Promise.resolve({ month }) }) : await periodList(props);
    const stream = await renderToReadableStream(trees);
    await stream.allReady;
    return new Response(stream, { headers:{ 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'private, no-store' } });
  };
}

test('fleet finance opens and pages only sealed unassigned rows for its requested account and month', async t => {
  const renderToReadableStream = await chargingSsr(t);
  const {default:CostPage} = await import('../app/mina-sidor/laddning/flottkostnader/[month]/page.tsx');
  const {default:EvidencePage} = await import('../app/mina-sidor/laddning/flottkostnader/[month]/utan-fordon/page.tsx');
  const key = randomBytes(32);
  const subject = randomUUID();
  const account = randomUUID();
  const sessionId = randomUUID();
  const month = '2026-10';
  const environment = {
    NEXT_PUBLIC_SUPABASE_URL:authOrigin,GRIDEX_CHARGING_LINK_ENABLED:'true',GRIDEX_CHARGING_API_ORIGIN:chargeOrigin,
    GRIDEX_CHARGING_SERVICE_KEY:key.toString('base64url'),GRIDEX_CHARGING_SERVICE_KEY_ID:'fixture',
  };
  const previous = Object.fromEntries(Object.keys(environment).map(name=>[name,process.env[name]]));
  Object.assign(process.env,environment);
  t.after(() => {
    for (const [name,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name]=value;
    }
  });
  const sessions = new Map([[sessionId,{user:{id:subject,email_confirmed_at:createdAt}}]]);
  const root = `/mina-sidor/laddning/flottkostnader/${month}`;
  const listing = `/v1/gridex/charging/roaming-cost-periods/${month}`;
  const request = new Request(`https://web.fixture.invalid${root}/utan-fordon?account=${account}`,{
    headers:{cookie:fixtureSessionCookie+'='+sessionId},
  });
  const cursor = 'scoped_unassigned_costs';
  const rows = Array.from({length:26},(_,index) => ({
    evidenceId:`42f138d8-6d3e-4631-b043-${String(index).padStart(12,'0')}`,revision:2,
    startsAt:String(Date.parse(month+'-18T10:00:00Z')),endsAt:String(Date.parse(month+'-18T11:00:00Z')),
    energyWh:'9007199254740991',publicCostExcludingVatMinor:'-82',privateSource:'fixture-private',
  }));
  const summary = {accountId:account,month,items:[],nextCursor:null,unassigned:{
    documentCount:'26',publicEnergyWh:'234187180623265766',publicCostExcludingVatMinor:'-2132',
    weightedPublicCostExcludingVatMinorPerKwh:'0',
  }};
  let outcome = {status:200,body:summary};
  const requests = [];
  t.mock.method(globalThis,'fetch',(input,options) => {
    requests.push({url:new URL(input),headers:options.headers,cache:options.cache});
    return Response.json(outcome.body,{status:outcome.status});
  });
  const render = (Page,query) => withBrowserSession(request,sessions,async () => {
    const tree = await Page({params:Promise.resolve({month}),searchParams:Promise.resolve(query)});
    const stream = await renderToReadableStream(tree);
    await stream.allReady;
    return new Response(stream).text();
  });
  const href = root+'/utan-fordon?account='+account;
  assert.doesNotMatch(await render(CostPage,{account}),/Visa poster utan fordonskoppling/);
  outcome = {status:200,body:{...summary,unassignedItemsAvailable:true}};
  assert.ok((await render(CostPage,{account})).includes('href="'+href+'"'));
  outcome = {status:200,body:{accountId:account,month,items:rows.slice(0,25),nextCursor:cursor}};
  const first = await render(EvidencePage,{account});
  assert.match(first,/2026-10-18T10:00:00.000Z/);
  assert.match(first,/Underlagsreferens.+Revision/s);
  assert.ok(first.includes(rows[0].evidenceId));
  assert.ok(!first.includes(rows[25].evidenceId));
  assert.doesNotMatch(first,/fixture-private/);
  assert.match(first,/0,82/);
  assert.ok(first.includes(`href="${href}&amp;cursor=${cursor}"`));
  outcome = {status:200,body:{accountId:account,month,items:rows.slice(25),nextCursor:null}};
  const last = await render(EvidencePage,{account,cursor});
  assert.ok(last.includes(rows[25].evidenceId));
  assert.doesNotMatch(last,/Visa fler poster/);
  assert.ok(last.includes('href="'+root+'?account='+account+'"'));
  const signed = requests.at(-1);
  const [header,claims,signature] = signed.headers.authorization.slice('Bearer '.length).split('.');
  assert.equal(signed.url.origin,chargeOrigin);
  assert.equal(signed.cache,'no-store');
  assert.equal(createHmac('sha256',key).update(header+'.'+claims).digest('base64url'),signature);
  assert.equal(JSON.parse(Buffer.from(claims,'base64url')).sub,subject);
  assert.equal(JSON.parse(Buffer.from(claims,'base64url')).target,listing+'/unassigned?'+new URLSearchParams({account,cursor}));
  for (const patch of [{accountId:randomUUID()},{month:'2026-09'},
    {items:[{...rows[0],endsAt:rows[0].startsAt}]},{items:[rows[0],rows[0]]}]) {
    outcome = {status:200,body:{accountId:account,month,items:[rows[0]],nextCursor:null,...patch}};
    const rejected = await render(EvidencePage,{account});
    assert.match(rejected,/Uppgifterna kan inte hämtas just nu/);
    assert.doesNotMatch(rejected,/Underlagsreferens/);
  }
  outcome = {status:403,body:{error:'charging_access_denied'}};
  assert.match(await render(EvidencePage,{account}),/Du har inte åtkomst/);
  outcome = {status:400,body:{error:'INVALID_CURSOR'}};
  assert.match(await render(EvidencePage,{account,cursor}),/Den här sidan kan inte öppnas/);
  outcome = {status:404,body:{error:'charging_item_not_found'}};
  assert.match(await render(EvidencePage,{account}),/Kostnadsperioden är inte tillgänglig/);
});

test('one customer invoice list shows each issuer and keeps both pagination scopes', async t => {
  const renderToReadableStream = await chargingSsr(t);
  const { default: Page } = await import('../app/dashboard/invoices/page.tsx');
  const key = randomBytes(32);
  const subject = randomUUID();
  const account = randomUUID();
  const subscription = randomUUID();
  const sessionId = randomUUID();
  const month = '2026-10';
  const nextChargingCursor = month+'.'+subscription;
  const environment = {
    NEXT_PUBLIC_SUPABASE_URL:authOrigin,GRIDEX_CHARGING_LINK_ENABLED:'true',GRIDEX_CHARGING_API_ORIGIN:chargeOrigin,
    GRIDEX_CHARGING_SERVICE_KEY:key.toString('base64url'),GRIDEX_CHARGING_SERVICE_KEY_ID:'fixture',
  };
  const previous = Object.fromEntries(Object.keys(environment).map(name=>[name,process.env[name]]));
  Object.assign(process.env,environment);
  t.after(() => {
    for (const [name,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name]=value;
    }
  });
  let electricityUnavailable = false;
  const visitedElectricityCursors = [];
  const session = {
    user:{id:subject,email_confirmed_at:createdAt},
    customerResource(resource,reference,cursor) {
      assert.equal(resource,'invoices');
      assert.equal(reference,undefined);
      visitedElectricityCursors.push(cursor);
      if (electricityUnavailable) throw new Error('Electricity fixture unavailable');
      return {data:[{id:'electricity-reference',invoice_reference:'electricity-reference',invoice_number:'EL-01',
        invoice_period_start:'2026-11-01',invoice_period_end:'2026-11-30',status:'paid',
        total_amount:1200,vat_amount:240,currency_code:'SEK'}],page:{nextCursor:'electric-next'}};
    },
  };
  const sessions = new Map([[sessionId,session]]);
  const request = new Request('https://web.fixture.invalid/dashboard/invoices',{
    headers:{cookie:fixtureSessionCookie+'='+sessionId},
  });
  let outcome = {status:200,body:{accountId:account,nextCursor:nextChargingCursor,items:[
    {subscriptionId:subscription,month,issuer:'Trafexa Nordic AB',invoiceNumber:'LADD-10',status:'paid',pdfUrl:'https://pay.stripe.com/not-for-list'},
  ]}};
  const requests = [];
  t.mock.method(globalThis,'fetch',(input,options) => {
    const url = new URL(input);
    requests.push({url,headers:options.headers,cache:options.cache});
    return Response.json(outcome.body,{status:outcome.status});
  });
  const render = search => withBrowserSession(request,sessions,async () => {
    const tree = await Page({searchParams:Promise.resolve(search)});
    const stream = await renderToReadableStream(tree);
    await stream.allReady;
    return new Response(stream).text();
  });
  const combined = await render({cursor:'electric-current'});
  assert.match(combined,/<ul[^>]*>.*EL-01.*Gridex El AB.*LADD-10.*Trafexa Nordic AB.*<\/ul>/s);
  assert.match(combined,/2026-11-01.*2026-11-30.*oktober 2026/s);
  assert.ok(combined.includes('href="/dashboard/invoices/electricity-reference"'));
  assert.ok(combined.includes(`href="/mina-sidor/laddning/hemunderlag/${subscription}/${month}/faktura?account=${account}"`));
  const older = combined.match(/href="([^"]+)"[^>]*>Visa fler laddfakturor/)?.[1]?.replaceAll('&amp;','&');
  const olderSearch = Object.fromEntries(new URL(older,'https://web.fixture.invalid').searchParams);
  assert.deepEqual(olderSearch,{cursor:'electric-current',chargingAccount:account,chargingCursor:nextChargingCursor});
  assert.doesNotMatch(combined,/pay\.stripe\.com/);

  outcome = {status:200,body:{accountId:account,nextCursor:null,items:[]}};
  const olderPage = await render(olderSearch);
  assert.match(olderPage,/Första laddfakturasidan/);
  assert.equal(visitedElectricityCursors.at(-1),'electric-current');
  const signed = requests.at(-1);
  const [header,claims,signature] = signed.headers.authorization.slice('Bearer '.length).split('.');
  assert.equal(signed.url.origin,chargeOrigin);
  assert.equal(signed.cache,'no-store');
  assert.equal(createHmac('sha256',key).update(header+'.'+claims).digest('base64url'),signature);
  assert.equal(JSON.parse(Buffer.from(claims,'base64url')).sub,subject);
  assert.equal(JSON.parse(Buffer.from(claims,'base64url')).target,
    '/v1/gridex/charging/invoices?'+new URLSearchParams({account,cursor:nextChargingCursor}));
  assert.match(olderPage,new RegExp('cursor=electric-next&amp;chargingAccount='+account+'&amp;chargingCursor='));
  outcome = {status:403,body:{error:'charging_access_denied'}};
  assert.match(await render(olderSearch),/EL-01.*Laddfakturorna kan inte visas/s);
  outcome = {status:409,body:{error:'charging_link_required'}};
  assert.match(await render({}),/EL-01.*Koppla ditt laddkonto/s);
  outcome = {status:200,body:{accountId:account,nextCursor:null,items:[
    {subscriptionId:subscription,month,issuer:'Trafexa Nordic AB',invoiceNumber:'LADD-10',status:'paid'},
  ]}};
  electricityUnavailable = true;
  assert.match(await render({}),/LADD-10.*Elfakturorna kan inte hämtas just nu/s);
});

test('home invoice SSR shows a PDF only from the verified signed account and period response', async t => {
  const renderToReadableStream = await chargingSsr(t);
  const {default: Page} = await import('../app/mina-sidor/laddning/hemunderlag/[subscription]/[month]/faktura/page.tsx');
  const account = randomUUID();
  const subscription = randomUUID();
  const month = '2026-10';
  const sessionId = randomUUID();
  const subject = randomUUID();
  const key = randomBytes(32);
  const environment = {
    NEXT_PUBLIC_SUPABASE_URL: authOrigin, GRIDEX_CHARGING_LINK_ENABLED:'true',GRIDEX_CHARGING_API_ORIGIN:chargeOrigin,
    GRIDEX_CHARGING_SERVICE_KEY:key.toString('base64url'),GRIDEX_CHARGING_SERVICE_KEY_ID:'fixture',
  };
  const previous = Object.fromEntries(Object.keys(environment).map(name=>[name,process.env[name]]));
  Object.assign(process.env,environment);
  t.after(() => {
    globalThis.fetch = localFetch;
    for (const [name,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  const sessions = new Map([[sessionId,{user:{id:subject,email_confirmed_at:createdAt}}]]);
  const target = new Request(`https://web.fixture.invalid/mina-sidor/laddning/hemunderlag/${subscription}/${month}/faktura?account=${account}`,{
    headers:{cookie:fixtureSessionCookie+'='+sessionId},
  });
  const pdfUrl = 'https://pay.stripe.com/invoice/acct_fixture/test_document/pdf?s=test';
  const signedPath = `/v1/gridex/charging/home-settlements/${subscription}/${month}/invoice?account=${account}`;
  const document = {accountId:account,subscriptionId:subscription,month,issuer:'Trafexa Nordic AB',invoiceNumber:'TEST-01',status:'paid',pdfUrl};
  const render = (payload, status=200) => {
    globalThis.fetch = async (input, options) => {
      assert.equal(input,chargeOrigin+signedPath);
      assert.equal(options.cache,'no-store');
      const [header,claims,signature] = options.headers.authorization.slice('Bearer '.length).split('.');
      assert.equal(createHmac('sha256',key).update(header+'.'+claims).digest('base64url'),signature);
      assert.equal(JSON.parse(Buffer.from(claims,'base64url')).target,signedPath);
      assert.equal(JSON.parse(Buffer.from(claims,'base64url')).sub,subject);
      return Response.json(payload,{status});
    };
    return withBrowserSession(target,sessions,async () => {
      const tree = await Page({params:Promise.resolve({subscription,month}),searchParams:Promise.resolve({account})});
      const stream = await renderToReadableStream(tree);
      await stream.allReady;
      return new Response(stream).text();
    });
  };
  const valid = await render(document);
  assert.ok(valid.includes(`href="${pdfUrl}"`));
  assert.match(valid,/referrerPolicy="no-referrer"/i);
  assert.match(valid,/Trafexa Nordic AB/);
  assert.match(valid,/2026-10/);
  assert.match(valid,/TEST-01/);
  assert.match(valid,/Aktuell rabatt är okänd/);
  const servicePeriod = {startsAt:'2026-10-31T23:00:00.000Z',endsAt:'2026-11-30T23:00:00.000Z',amountMinor:'166000',discountMinor:'9000'};
  const priced = await render({...document,servicePeriod});
  assert.match(priced,/2026-11-01.*2026-12-01.*1\s570,00\skr efter 90,00\skr i rabatt/);
  assert.match(await render({...document,servicePeriod:{...servicePeriod,discountMinor:'-1'}}),/Laddfakturan kan inte hämtas just nu/);
  for (const patch of [
    {accountId:randomUUID()}, {subscriptionId:randomUUID()}, {month:'2026-09'},
    {issuer:'Annan Utställare AB'}, {status:'draft'}, {pdfUrl:'https://pay.stripe.com.evil.example/invoice/id/pdf'},
    {pdfUrl:'https://pay.stripe.com/invoice/acct_fixture/test_document'},
  ]) {
    const invalid = await render({...document,...patch});
    assert.match(invalid,/Laddfakturan kan inte hämtas just nu/);
    assert.doesNotMatch(invalid,/Öppna laddfakturan som PDF|pay\.stripe\.com/);
  }
  const missing = await render({error:'charging_invoice_unavailable'},404);
  assert.match(missing,/Ingen verifierad laddfaktura/);
  assert.doesNotMatch(missing,/Öppna laddfakturan som PDF/);
  const revoked = await render({error:'charging_access_denied'},403);
  assert.match(revoked,/Du har inte åtkomst/);
  assert.doesNotMatch(revoked,/Öppna laddfakturan som PDF/);
});

test('initial invoice navigation and SSR verify the paid order, issuer and positive service period', async t => {
  const renderToReadableStream = await chargingSsr(t);
  const {default:OrderPage} = await import('../app/mina-sidor/laddning/[kind]/[reference]/page.tsx');
  const {default:InvoicePage,metadata} = await import('../app/mina-sidor/laddning/[kind]/[reference]/faktura/page.tsx');
  const account = randomUUID();
  const order = randomUUID();
  const sessionId = randomUUID();
  const subject = randomUUID();
  const key = randomBytes(32);
  const environment = {
    NEXT_PUBLIC_SUPABASE_URL: authOrigin,GRIDEX_CHARGING_LINK_ENABLED:'true',GRIDEX_CHARGING_API_ORIGIN:chargeOrigin,
    GRIDEX_CHARGING_SERVICE_KEY:key.toString('base64url'),GRIDEX_CHARGING_SERVICE_KEY_ID:'fixture',
  };
  const previous = Object.fromEntries(Object.keys(environment).map(name=>[name,process.env[name]]));
  Object.assign(process.env,environment);
  t.after(() => {
    for (const [name,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  const sessions = new Map([
    [sessionId,{user:{id:subject,email_confirmed_at:createdAt}}],
    ['unverified',{user:{id:subject}}],
  ]);
  const orderPath = `/mina-sidor/laddning/ordrar/${order}`;
  const invoicePath = `${orderPath}/faktura?account=${account}`;
  const orderTarget = `/v1/gridex/charging/orders/${order}`;
  const invoiceTarget = `${orderTarget}/invoice?account=${account}`;
  const signedReads = [];
  let upstream;
  t.mock.method(globalThis,'fetch',async (input, options) => {
    const url = new URL(input);
    const signed = url.pathname + url.search;
    assert.equal(url.origin,chargeOrigin);
    assert.equal(options.cache,'no-store');
    const [header,claimText,signature] = options.headers.authorization.slice('Bearer '.length).split('.');
    assert.equal(createHmac('sha256',key).update(header+'.'+claimText).digest('base64url'),signature);
    const claims = JSON.parse(Buffer.from(claimText,'base64url'));
    assert.equal(claims.target,signed);
    assert.equal(claims.sub,subject);
    assert.equal(claims.op,'charging.read');
    signedReads.push(signed);
    return Response.json(upstream.payload,{status:upstream.status});
  });
  async function render(Page, {payload,status=200,kind='ordrar',accountQuery=account,session=sessionId} = {}) {
    upstream = {payload,status};
    const path = Page === OrderPage ? orderPath : invoicePath;
    const request = new Request('https://web.fixture.invalid'+path,{
      headers:session ? {cookie:fixtureSessionCookie+'='+session} : {},
    });
    return withBrowserSession(request,sessions,async () => {
      const tree = await Page({params:Promise.resolve({kind,reference:order}),searchParams:Promise.resolve({account:accountQuery})});
      const stream = await renderToReadableStream(tree);
      await stream.allReady;
      return new Response(stream).text();
    });
  }
  const detail = {id:order,accountId:account,status:'paid',vehicleId:null,plate:null,createdAt};
  assert.ok((await render(OrderPage,{payload:{...detail,initialInvoiceAvailable:true}})).includes(`href="${invoicePath}"`));
  assert.deepEqual(signedReads,[orderTarget]);
  assert.doesNotMatch(await render(OrderPage,{payload:detail}),/abonnemangets första faktura/i);
  assert.doesNotMatch(await render(OrderPage,{payload:{...detail,status:'pending',initialInvoiceAvailable:true}}),/abonnemangets första faktura/i);
  assert.match(await render(OrderPage,{payload:{...detail,status:'refunded',initialInvoiceAvailable:true}}),/Kontrollera abonnemangets första faktura/);

  const pdfUrl = 'https://pay.stripe.com/invoice/acct_fixture/test_document/pdf?s=test';
  const document = {accountId:account,orderId:order,issuer:'Trafexa Nordic AB',invoiceNumber:'TEST-START',status:'paid',pdfUrl,
    periodStartsAt:'2026-12-10T20:53:34.000Z',periodEndsAt:'2027-01-10T20:53:34.000Z'};
  const valid = await render(InvoicePage,{payload:document});
  assert.equal(signedReads.at(-1),invoiceTarget);
  assert.equal(metadata.referrer,'no-referrer');
  assert.ok(valid.includes(`href="${pdfUrl}"`));
  assert.match(valid,/referrerPolicy="no-referrer"/i);
  assert.match(valid,/Trafexa Nordic AB/);
  assert.match(valid,/TEST-START/);
  assert.match(valid,/Tjänsteperiod/);
  assert.ok(valid.includes(`dateTime="${document.periodStartsAt}"`));
  assert.ok(valid.includes(`dateTime="${document.periodEndsAt}"`));
  assert.doesNotMatch(valid,/Svensk moms/);
  const vat={currency:'SEK',percent:25,netMinor:132800,taxMinor:33200,grossMinor:166000};
  for(const [termsVersion,issuer] of [['privat-2026-12-11-v6','Trafexa Nordic AB'],['privat-v7','Gridex El AB'],['sandbox-private-v7','Gridex El AB']]){
    const receipt=await render(InvoicePage,{payload:{...document,termsVersion,issuer,vat}});
    assert.ok(receipt.includes(issuer));
    assert.match(receipt,/Svensk moms 25 %/);
    assert.match(receipt,/332,00/);
    assert.match(receipt,/1\s328,00/);
    assert.match(receipt,/1\s660,00/);
  }
  for (const patch of [
    {issuer:'Gridex El AB'}, {issuer:'Gridex El AB',termsVersion:'privat-v7'}, {termsVersion:'privat-v7',vat},
    {issuer:'Gridex El AB',termsVersion:'privat-v7',vat:{...vat,taxMinor:33000,netMinor:133000}},
    {issuer:'Gridex El AB',termsVersion:'privat-v7',vat:{...vat,currency:'EUR'}},
    {accountId:randomUUID()}, {orderId:randomUUID()}, {issuer:'Annan Utställare AB'}, {status:'open'},
    {periodEndsAt:document.periodStartsAt}, {periodEndsAt:'2026-11-10T20:53:34.000Z'},
    {periodStartsAt:'2026-11-31T20:53:34.000Z'}, {periodEndsAt:'2027-01-10T21:53:34.000+01:00'},
    {pdfUrl:'https://pay.stripe.com.evil.example/invoice/acct_fixture/test_document/pdf'},
    {pdfUrl:'https://pay.stripe.com/invoice/acct_fixture/test_document'},
  ]) {
    const invalid = await render(InvoicePage,{payload:{...document,...patch}});
    assert.match(invalid,/Laddfakturan kan inte hämtas just nu/);
    assert.doesNotMatch(invalid,/TEST-START|Öppna laddfakturan som PDF|pay\.stripe\.com/);
  }
  for (const [status,error,message] of [
    [404,'charging_invoice_unavailable',/Ingen verifierad laddfaktura/],
    [403,'charging_access_denied',/Du har inte åtkomst/],
    [409,'charging_link_required',/Koppla ditt laddkonto/],
  ]) {
    const unavailable = await render(InvoicePage,{payload:{error},status});
    assert.match(unavailable,message);
    assert.doesNotMatch(unavailable,/Öppna laddfakturan som PDF/);
  }
  const readsBeforeUnverified = signedReads.length;
  await assert.rejects(render(InvoicePage,{payload:document,session:null}),error =>
    error.digest?.includes('/login?'+new URLSearchParams({next:invoicePath})));
  assert.doesNotMatch(await render(InvoicePage,{payload:document,session:'unverified'}),/Öppna laddfakturan som PDF/);
  await assert.rejects(render(InvoicePage,{payload:document,kind:'sessioner'}),error => error.digest === 'NEXT_HTTP_ERROR_FALLBACK;404');
  await assert.rejects(render(InvoicePage,{payload:document,accountQuery:[account,randomUUID()]}),error =>
    error.digest === 'NEXT_HTTP_ERROR_FALLBACK;404');
  assert.equal(signedReads.length,readsBeforeUnverified);
});

function registerBrowserCustomer({ claim, token, account }, sessions, tokens) {
  const user = { id: randomUUID(), email: 'same@example.test', email_confirmed_at: createdAt, is_anonymous: false };
  const webSession = randomUUID(), otherSession = randomUUID();
  for (const id of [webSession, otherSession]) sessions.set(id, { user, claims: { iss: issuer, sub: user.id, session_id: id } });
  tokens.set(token, { ...claim, sessionId: randomUUID(), issuedAt: Math.floor(Date.now() / 1000),
    assurance: 'aal1', email: user.email, emailVerified: true });
  return { token, account, webSession, otherSession };
}

async function seedCustomer(stack, sessions, tokens, label, products, plate, active = false) {
  const { claim, token, account } = await stack.customer(label, { business: false, licensed: false });
  for (const product of products) await stack.pg.query(`INSERT INTO charging_subscription.product_access
    (account_id,product_key,status,version,approved_by,reason) VALUES ($1,$2,'active',1,$3,'Local browser fixture')`,
  [account, product, claim.subject]);

  const vehicle = await stack.car({ claim, account }, {});
  await stack.pg.query("UPDATE charging_subscription.vehicles SET plate=$2,verified_at=now(),verification_ref='browser-fixture' WHERE id=$1", [vehicle, plate]);
  const product = randomUUID(), order = randomUUID(), subscription = randomUUID(), chargingSession = randomUUID();
  await stack.pg.query(`INSERT INTO charging_subscription.products(name,id,kind,amount_minor,currency,terms_version,network_policy)
    VALUES ('Fixture',$1,'recurring',100,'sek','fixture','fixture')`, [product]);
  await stack.pg.query(`INSERT INTO charging_subscription.orders
    (id,account_id,product_id,vehicle_id,quantity,state,idempotency_key,request_hash,created_at)
    VALUES ($1,$2,$3,$4,1,'paid',($1::uuid)::text,'fixture',$5)`, [order, account, product, vehicle, createdAt]);
  await stack.pg.query(`INSERT INTO charging_subscription.subscriptions
    (id,account_id,vehicle_id,order_id,contract,billing,starts_at,ends_at)
    VALUES ($1,$2,$3,$4,'active','paid','2026-12-01','2027-01-01')`, [subscription, account, vehicle, order]);
  await stack.pg.query(`INSERT INTO charging_subscription.sessions
    (id,account_id,subscription_id,vehicle_id,evse_id,provider,status,created_at)
    VALUES ($1,$2,$3,$4,'fixture','fixture',$5,$6)`,
  [chargingSession, account, subscription, vehicle, active ? 'charging' : 'completed', createdAt]);
  if (active) await stack.pg.query(`INSERT INTO charging_subscription.sessions
    (id,account_id,subscription_id,vehicle_id,evse_id,provider,status,created_at)
    SELECT gen_random_uuid(),$1,$2,$3,'fixture','fixture','completed',$4::timestamptz+n*interval '1 minute'
    FROM generate_series(1,26) n`, [account, subscription, vehicle, createdAt]);

  return { ...registerBrowserCustomer({ claim, token, account }, sessions, tokens),
    plate, vehicle, order, subscription, chargingSession, active };
}

async function webSessionCookie(context, origin, value) {
  await context.addCookies([{ name: fixtureSessionCookie, value, url: origin, secure: true, httpOnly: true, sameSite: 'Lax' }]);
}

function browserRequest(page, path, session, body) {
  return page.evaluate(async ({ path, session, install, body }) => {
    const headers = session ? { authorization: `Bearer ${session}`, 'X-Gridex-App': install } : {};
    const response = await fetch(path, body === undefined ? { headers, cache: 'no-store' } : {
      method:'POST', headers:{...headers,'content-type':'application/json'}, body:JSON.stringify(body),
    });
    return {
      status: response.status, cache: response.headers.get('cache-control'),
      requestId: response.headers.get('x-request-id'), data: await response.json(),
    };
  }, { path, session, install, body });
}

test('Gridex Web browser linking, scoped Web and app reads, revoke and rollback use the isolated charging platform', { timeout: 45_000 }, async t => {
  const requestedCheckout = process.env.CHARGING_FIXTURE_CHECKOUT;
  assert.ok(requestedCheckout, 'Set CHARGING_FIXTURE_CHECKOUT to the local charging subscription checkout');
  assert.match(chargingRevision, /^[a-f0-9]{40}$/);
  const chargingCheckout = await realpath(requestedCheckout);
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: chargingCheckout, encoding: 'utf8' }).trim(), chargingRevision);
  const fromCharging = path => import(pathToFileURL(join(chargingCheckout, path)).href);
  const { createEnergyStack } = await fromCharging('test/support/energy-stack.mjs');
  const { GridexCustomerLink } = await fromCharging('src/gridex-customer-link.mjs');
  const { HttpError } = await fromCharging('src/http-error.mjs');
  const { server } = await fromCharging('src/http.mjs');
  const previousDirectory = process.cwd();
  let stack;
  process.chdir(chargingCheckout);
  try { stack = await createEnergyStack(); }
  finally { process.chdir(previousDirectory); }
  t.after(() => stack.close());

  const tokens = new Map(), sessions = new Map(), approvedCodes = new Map();
  const chargingOnly = await seedCustomer(stack, sessions, tokens, 'charging only', ['charging_subscription'], 'SIM101', true);
  const combined = await seedCustomer(stack, sessions, tokens, 'combined', ['charging_subscription', 'electricity_contract'], 'SIM202');
  let fleet;
  if (fleetEnabled) {
    const { importChargingEvidence, reviewChargingAttribution } = await fromCharging('src/charging-evidence.mjs');
    const { closeRoamingCosts } = await fromCharging('src/roaming-cost-close.mjs');
    fleet = await seedFleetBrowserFixture(stack, { importChargingEvidence, closeRoamingCosts,
      reviewChargingAttribution:breakdownEnabled ? reviewChargingAttribution : undefined });
  }
  const key = randomBytes(32);
  const auth = { verify(token) {
    const claims = tokens.get(token);
    if (!claims) throw new HttpError(401, 'UNAUTHENTICATED');
    return claims;
  } };
  const publicOptions = { service: stack.service, auth };
  let enabledApi, disabledApi, activeApi, sites;
  const traceEvents = [];
  const priorInfo = console.info;
  console.info = (message, ...args) => {
    if (typeof message === 'string' && (message.startsWith('{"event":"gridex_charging_upstream"') ||
      message.startsWith('{"event":"gridex_charging_request"'))) traceEvents.push(JSON.parse(message));
    else priorInfo(message, ...args);
  };
  const appliedEnv = new Map();
  const applyEnv = values => {
    for (const [name, value] of Object.entries(values)) {
      appliedEnv.set(name, process.env[name]);
      process.env[name] = value;
    }
  };
  t.after(async () => {
    globalThis.fetch = localFetch;
    console.info = priorInfo;
    for (const [name, value] of appliedEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await sites?.close();
    await Promise.all([enabledApi, disabledApi].filter(Boolean).map(api => new Promise(resolve => api.close(resolve))));
  });

  applyEnv({
    NEXT_PUBLIC_SUPABASE_URL: authOrigin, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture-publishable-key',
    GRIDEX_CHARGING_LINK_ENABLED: 'true', GRIDEX_CHARGING_API_ORIGIN: chargeOrigin,
    GRIDEX_CHARGING_SERVICE_KEY: key.toString('base64url'), GRIDEX_CHARGING_SERVICE_KEY_ID: 'fixture',
    GRIDEX_MOBILE_CHARGING_ENABLED: 'true', GRIDEX_MOBILE_CHARGING_BUILDS: 'ios/preview/se.gridex.fixture/1.2.3/4',
    GRIDEX_MOBILE_CONFIG_ENABLED: 'false',
  });
  if (planEnabled) {
    applyEnv({GRIDEX_PLAN_PILOT:'true', GRIDEX_PLAN_EXCEPTIONS:'false', GRIDEX_DEPARTURE_GRANTS:'false'});
    await stack.pg.exec(readFileSync(join(chargingCheckout,'database/optional/gridex-customer-schedules.sql'),'utf8'));
  }
  const { GET: linkGet, POST: linkPost } = await import('../app/api/charging/link/[action]/route.ts');
  const { POST: mobilePlan } = await import('../app/api/mobile/customer/charging/plan/route.ts');
  const { GET: mobileOverview } = await import('../app/api/mobile/customer/charging/overview/route.ts');
  const { GET: mobileOrders } = await import('../app/api/mobile/customer/charging/orders/route.ts');
  const { GET: mobileDetail } = await import('../app/api/mobile/customer/charging/[kind]/[reference]/route.ts');
  const { ChargingServiceError, chargingLinkEnabled, loadChargingOverview, loadChargingOrders, loadChargingDetail,
    loadChargingVehicles, loadChargingFleetCosts, loadChargingFleetVehicleCosts } = await import('../lib/charging/accountLink.ts');
  let mobileBreakdown, renderFleetPage;
  if (breakdownEnabled) {
    ({ GET:mobileBreakdown } = await import('../app/api/mobile/customer/charging/roaming-cost-periods/[month]/vehicle-totals/route.ts'));
    renderFleetPage = await loadFleetPages(t);
  }
  const webReads = new Map([['overview',loadChargingOverview],['orders',loadChargingOrders]]);
  const mobileReads = new Map([['overview',mobileOverview],['orders',mobileOrders]]);
  if (fleet) {
    const { GET: mobileVehicles } = await import('../app/api/mobile/customer/charging/vehicles/route.ts');
    const { GET: mobileCosts } = await import('../app/api/mobile/customer/charging/roaming-cost-periods/route.ts');
    mobileReads.set('vehicles', mobileVehicles);
    mobileReads.set('roaming-cost-periods', mobileCosts);
    webReads.set('vehicles', loadChargingVehicles);
    webReads.set('roaming-cost-periods', loadChargingFleetCosts);
  }

  const webRead = async (url) => {
    const headers = { 'Cache-Control': 'private, no-store' };
    if (!chargingLinkEnabled()) return Response.json({ code: 'not_found' }, { status: 404, headers });
    const { user } = await getPortalSession();
    const account = url.searchParams.get('account'), cursor = url.searchParams.get('cursor');
    try {
      const readList = webReads.get(url.pathname.slice('/fixture/web/'.length));
      if (readList) return Response.json(await readList(user.id, { account, cursor }), { headers });
      const totals = breakdownEnabled && vehicleTotalsPath.exec(url.pathname.slice('/fixture/web/'.length));
      if (totals) return Response.json(await loadChargingFleetVehicleCosts(user.id, { account, cursor, month:totals[1] }), { headers });
      const [, , , section, reference] = url.pathname.split('/');
      return Response.json(await loadChargingDetail(user.id, { section, reference }), { headers });
    } catch (error) {
      if (!(error instanceof ChargingServiceError)) throw error;
      return Response.json({ code: error.code }, { status: error.status, headers });
    }
  };

  sites = await createBrowserSites({
    web: request => withBrowserSession(request, sessions, async () => {
      const url = new URL(request.url);
      if (url.pathname.startsWith(link)) {
        const params = Promise.resolve({ action: url.pathname.slice(link.length) });
        return (request.method === 'POST' ? linkPost : linkGet)(request, { params });
      }
      if (url.pathname.startsWith(mobile)) {
        const resource = url.pathname.slice(mobile.length);
        if (resource === 'plan' && request.method === 'POST') return mobilePlan(request);
        const readList = mobileReads.get(resource);
        if (readList) return readList(request);
        const totals = mobileBreakdown && vehicleTotalsPath.exec(resource);
        if (totals) return mobileBreakdown(request, { params:Promise.resolve({ month:totals[1] }) });
        const [kind, reference] = resource.split('/');
        return mobileDetail(request, { params: Promise.resolve({ kind, reference }) });
      }
      if (url.pathname.startsWith('/fixture/web/')) return webRead(url);
      const fleetPage = renderFleetPage && fleetPagePath.exec(url.pathname);
      if (fleetPage) return renderFleetPage(url, fleetPage[1]);
      if (url.pathname === overview) return html(`<h1>Lokal laddpilot</h1><form action="${link}begin" method="post"><button>Koppla laddkontot</button></form><form action="${link}revoke" method="post"><button>Ta bort kopplingen</button></form>`);
      return new Response(null, { status: 404 });
    }),
    portal: async request => {
      const url = new URL(request.url);
      if (url.pathname === '/koppla-gridex') return html(`<h1>Godkänn laddkontot</h1><button id="approve">Godkänn</button><script>
        document.querySelector('#approve').onclick = async () => {
          const attempt = new URLSearchParams(location.hash.slice(1)).get('attempt');
          const response = await fetch('/fixture/approve', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({attempt})});
          if (!response.ok) return;
          const {code} = await response.json();
          location.href = ${JSON.stringify(sites.webOrigin + link + 'return')} + '#code=' + code;
        };
      </script>`);
      if (url.pathname === '/fixture/approve' && request.method === 'POST') {
        const token = cookieValue(request, portalCookie);
        const response = await localFetch(activeApi + '/v1/gridex/customer-link/approve', {
          method: 'POST', redirect: 'error', body: await request.text(), headers: {
            authorization: 'Bearer ' + token, 'content-type': 'application/json', origin: sites.portalOrigin,
          },
        });
        if (response.ok) approvedCodes.set(token, (await response.clone().json()).code);
        return response;
      }
      return new Response(null, { status: 404 });
    },
  });
  applyEnv({ GRIDEX_CHARGING_WEB_ORIGIN: sites.webOrigin, GRIDEX_CHARGING_PORTAL_ORIGIN: sites.portalOrigin });
  enabledApi = server({ ...publicOptions, corsOrigins: [sites.portalOrigin],
    gridexCustomerLink: { issuer, keys: new Map([['fixture',key]]), service: new GridexCustomerLink(stack.db) } });
  disabledApi = server(publicOptions);
  const onOrigin = await listen(enabledApi), offOrigin = await listen(disabledApi);
  activeApi = onOrigin;

  let upstreamRequests = 0;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === chargeOrigin && /^\/v1\/gridex\//.test(url.pathname)) {
      upstreamRequests++;
      return localFetch(activeApi + url.pathname + url.search, { method: request.method, headers: request.headers,
        ...(request.body ? { body: await request.text() } : {}), signal: request.signal, redirect: 'error' });
    }
    if (url.href === `${issuer}/user`) {
      const token = request.headers.get('authorization')?.replace(/^Bearer /, '');
      const session = sessions.get(token);
      return session ? Response.json(session.user) : Response.json({ message: 'Session missing' }, { status: 401 });
    }
    assert.fail(`Unexpected fixture request to ${url.origin}`);
  };

  const start = async customer => {
    const context = await sites.newBrowserContext();
    await webSessionCookie(context, sites.webOrigin, customer.webSession);
    await context.addCookies([{ name: portalCookie, value: customer.token, url: sites.portalOrigin, secure: true, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    await page.goto(sites.webOrigin + overview);
    assert.equal((await browserRequest(page, mobile + 'overview', customer.webSession)).status, 409);
    await page.getByRole('button', { name: 'Koppla laddkontot' }).click();
    await page.waitForURL(url => url.origin === sites.portalOrigin && url.pathname === '/koppla-gridex' && url.hash.startsWith('#attempt='));
    const cookies = await context.cookies(sites.webOrigin + link + 'complete');
    const attempt = cookies.find(cookie => cookie.name === '__Secure-gridex-charging-attempt');
    assert.deepEqual({ secure: attempt.secure, httpOnly: attempt.httpOnly, sameSite: attempt.sameSite, path: attempt.path },
      { secure: true, httpOnly: true, sameSite: 'Lax', path: '/api/charging/link' });
    assert.equal((await context.cookies(sites.portalOrigin)).some(cookie => cookie.name === attempt.name), false);
    return { context, page, attempt };
  };

  const approve = async (page, status) => {
    const approval = page.waitForResponse(response => response.url() === sites.portalOrigin + '/fixture/approve');
    const completed = page.waitForResponse(response => response.url() === sites.webOrigin + link + 'complete');
    await page.getByRole('button', { name: 'Godkänn' }).click();
    assert.equal((await completed).status(), status);
    await page.waitForURL(url => url.origin === sites.webOrigin && url.pathname === overview);
    assert.equal(new URL(page.url()).hash, '');
    assert.equal((await approval).status(), 200);
  };

  const first = await start(chargingOnly);
  await webSessionCookie(first.context, sites.webOrigin, chargingOnly.otherSession);
  await approve(first.page, 409);
  const code = approvedCodes.get(chargingOnly.token);
  approvedCodes.delete(chargingOnly.token);
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await browserRequest(first.page, '/fixture/web/overview')).status, 409);
  await webSessionCookie(first.context, sites.webOrigin, chargingOnly.webSession);
  const completed = first.page.waitForResponse(response => response.url() === sites.webOrigin + link + 'complete');
  await first.page.goto(sites.webOrigin + link + 'return#code=' + code);
  assert.equal((await completed).status(), 204);
  await first.page.waitForURL(sites.webOrigin + overview);
  assert.equal((await first.context.cookies(sites.webOrigin + link + 'complete')).some(cookie => cookie.name === first.attempt.name), false);

  const second = await start(combined);
  await approve(second.page, 204);

  for (const [customer, other, { page }] of [[chargingOnly,combined,first], [combined,chargingOnly,second]]) {
    const web = await browserRequest(page, '/fixture/web/overview');
    assert.equal(web.status, 200);
    assert.equal(web.cache, 'private, no-store');
    assert.equal(web.data.accountId, customer.account);
    assert.deepEqual(web.data.vehicles.map(row => row.plate), [customer.plate]);
    assert.deepEqual(web.data.subscriptions.map(row => row.id), [customer.subscription]);
    const activeItems = customer.active ? [{id:customer.chargingSession,vehicleId:customer.vehicle,plate:customer.plate,status:'charging',createdAt}] : [];
    assert.deepEqual(web.data.activeSessions, {items:activeItems,hasMore:false});
    if (customer.active) {
      assert.equal(web.data.sessions.length, 25);
      assert.ok(web.data.sessions.every(row => row.status === 'completed'));
      assert.equal(web.data.page.hasMore, true);
      const next = new URLSearchParams({account:customer.account,cursor:web.data.page.nextCursor});
      const nextPage = await browserRequest(page, mobile + 'overview?' + next, customer.webSession);
      assert.equal(nextPage.status, 200);
      assert.deepEqual(nextPage.data.data.charging.activeSessions, web.data.activeSessions);
    } else assert.deepEqual(web.data.sessions.map(row => row.id), [customer.chargingSession]);
    const appOverview = await browserRequest(page, mobile + 'overview', customer.webSession);
    assert.deepEqual(appOverview.data.data.charging, web.data);
    const webTrace = traceEvents.find(event => event.event === 'gridex_charging_upstream' && event.requestId === appOverview.requestId);
    assert.ok(webTrace?.chargingRequestId);
    assert.notEqual(webTrace.requestId, webTrace.chargingRequestId);
    assert.deepEqual(traceEvents.find(event => event.event === 'gridex_charging_request' && event.requestId === webTrace.chargingRequestId), {
      event: 'gridex_charging_request', requestId: webTrace.chargingRequestId, operation: 'charging.overview', status: 200,
    });

    const webOrders = await browserRequest(page, '/fixture/web/orders?account=' + customer.account);
    const appOrders = await browserRequest(page, mobile + 'orders?account=' + customer.account, customer.webSession);
    assert.equal(webOrders.status, 200);
    assert.deepEqual(webOrders.data.orders.map(row => row.id), [customer.order]);
    assert.deepEqual(appOrders.data.data.charging, webOrders.data);
    assert.deepEqual((await browserRequest(page, '/fixture/web/orders?account=' + other.account)).data,
      { code: 'charging_access_denied' });
    assert.deepEqual((await browserRequest(page, '/fixture/web/laddorder/' + other.order)).data,
      { code: 'charging_item_not_found' });
    for (const target of [mobile + 'orders?account=' + other.account, mobile + 'orders/' + other.order]) {
      const denied = await browserRequest(page, target, customer.webSession);
      assert.equal(denied.status, target.includes('?') ? 403 : 404);
      assert.equal(denied.data.data, undefined);
    }
    assert.equal((await browserRequest(page, mobile + 'orders/' + customer.order, customer.webSession)).data.data.charging.id, customer.order);
    assert.equal((await browserRequest(page, '/fixture/web/laddsession/' + customer.chargingSession)).data.id, customer.chargingSession);
  }

  if (process.env.CHARGING_FIXTURE_RECEIPT === 'true') await t.test('one verified meter receipt reaches both Gridex Web and mobile history and detail', async () => {
    const { recordSessionReceipt } = await fromCharging('src/session-receipt.mjs');
    const {account, vehicle, chargingSession, webSession} = combined;
    const providerSessionId='sim-'+chargingSession;
    const endedAtMs=Date.now()-10000;
    await stack.pg.query(`UPDATE charging_subscription.sessions SET provider_session_id=$2,
      created_at=now()-interval '1 hour',updated_at=now() WHERE id=$1`,[chargingSession,providerSessionId]);
    const receipt={provider:'fixture',evseId:'fixture',vehicleId:vehicle,providerSessionId,
      verified:true,reference:'simulation',revision:1,meterEpoch:'meter',endMeterEpoch:'meter',
      startedAtMs:endedAtMs-1800000,endedAtMs,startWh:10000,endWh:22345,
      currency:'SEK',vatIncluded:true,costIncludingVatMinor:1724};
    assert.equal(await recordSessionReceipt(stack.db,{accountId:account,sessionId:chargingSession,receipt}),'stored');
    const webHistory=await browserRequest(second.page,'/fixture/web/overview');
    const webDetail=await browserRequest(second.page,'/fixture/web/laddsession/'+chargingSession);
    const appHistory=await browserRequest(second.page,mobile+'overview',webSession);
    const appDetail=await browserRequest(second.page,mobile+'sessions/'+chargingSession,webSession);
    for(const row of [webHistory.data.sessions[0],webDetail.data,appHistory.data.data.charging.sessions[0],appDetail.data.data.charging]){
      assert.equal(row.id,chargingSession);
      assert.equal(row.energyWh,12345);
      assert.equal(row.costIncludingVatMinor,1724);
      assert.equal(row.meterEpoch,undefined);
    }
  });

  const planRequest = (action, input = {}) => browserRequest(first.page, mobile+'plan', chargingOnly.webSession, {
    apiVersion:2, account:chargingOnly.account, vehicle:chargingOnly.vehicle, action, ...input,
  });
  if (planEnabled) await t.test('owner can plan without sharing departures, and a repeated save cannot overwrite a schedule', async () => {
    const account = (await browserRequest(first.page,mobile+'overview',chargingOnly.webSession)).data.data.charging.accounts[0];
    assert.equal(account.energyAccess,'plan');
    const schedule = {days:[(new Date().getUTCDay()+2)%7+1],departure:'07:00',kw:6,goal:{unit:'kWh',amount:0.5},tariff:{kind:'fixed',ore:112}};
    const read = async (action, input) => {
      const result = await planRequest(action,input);
      assert.equal(result.status,200);
      assert.ok(result.requestId);
      assert.equal(result.data.data.charging.account,chargingOnly.account);
      assert.equal(result.data.data.charging.vehicle,chargingOnly.vehicle);
      return result.data.data.charging;
    };
    assert.equal((await read('load')).version,0);
    assert.equal((await read('save',{version:0,schedule})).version,1);
    assert.equal((await read('save',{version:0,schedule})).conflict,true);
    assert.deepEqual((await read('load')).rule,schedule);
    const preview = await read('preview',{schedule});
    assert.equal(preview.execution,'not_dispatched');
    assert.equal(preview.cost,0.56);
    assert.equal((await read('clear',{version:1})).version,2);
    assert.equal((await read('load')).rule,null);
  });
  if (fleet) await t.test('fleet vehicles and sealed costs honor live company membership across Web and app', async () => {
    const connect = async person => {
      const customer = registerBrowserCustomer(person, sessions, tokens);
      const { page } = await start(customer);
      await approve(page, 204);
      return { page, webSession:customer.webSession };
    };
    await verifyFleetBrowserFixture(fleet, { connect, browserRequest, fleetExportEnabled, fleetExportOrigin:sites.portalOrigin });
  });

  const revoked = first.page.waitForResponse(response => response.url() === sites.webOrigin + link + 'revoke');
  await first.page.getByRole('button', { name: 'Ta bort kopplingen' }).click();
  assert.equal((await revoked).status(), 303);
  await first.page.waitForURL(sites.webOrigin + overview + '?feedback=removed');
  assert.equal((await browserRequest(first.page, '/fixture/web/overview')).status, 403);
  if (planEnabled) assert.equal((await planRequest('load')).status,403);
  assert.equal((await browserRequest(first.page, mobile + 'orders/' + chargingOnly.order, chargingOnly.webSession)).status, 403);
  assert.equal((await browserRequest(second.page, '/fixture/web/overview')).status, 200);

  const beforeDisable = upstreamRequests;
  process.env.GRIDEX_CHARGING_LINK_ENABLED = 'false';
  assert.equal((await browserRequest(second.page, mobile + 'overview', combined.webSession)).status, 404);
  assert.equal((await browserRequest(second.page, link + 'return')).status, 404);
  assert.equal(upstreamRequests, beforeDisable);
  activeApi = offOrigin;
  assert.equal((await localFetch(offOrigin + '/v1/gridex/charging/overview', { redirect: 'error' })).status, 404);
  process.env.GRIDEX_CHARGING_LINK_ENABLED = 'true';
  assert.equal((await browserRequest(second.page, mobile + 'overview', combined.webSession)).status, 503);
  activeApi = onOrigin;
  assert.equal((await browserRequest(first.page, mobile + 'overview', chargingOnly.webSession)).status, 403);
  assert.equal((await browserRequest(second.page, mobile + 'overview', combined.webSession)).status, 200);
  t.diagnostic(`Verified Web ${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: webCheckout, encoding: 'utf8' }).trim()} with charging ${chargingRevision.slice(0, 7)} across browser link, reads, revoke, pause and re-enable.`);
});
