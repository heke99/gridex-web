import assert from 'node:assert/strict';
import test from 'node:test';
import {renderToReadableStream,renderToStaticMarkup} from 'react-dom/server';
import {fixtureSessionCookie,withBrowserSession} from './fixtures/gridex-link-browser-session.mjs';
import {productionTermsEvidence,sandboxTermsEvidence} from './fixtures/charging-terms-evidence.mjs';

test('the private web order renders verified terms evidence with only the published production PDF link', async t => {
  const subject = '11111111-1111-4111-8111-111111111111';
  const reference = '44444444-4444-4444-8444-444444444444';
  const accountId = '55555555-5555-4555-8555-555555555555';
  const api = 'https://charging.fixture.invalid';
  const environment = {
    GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN:'https://ladda.gridex.se', GRIDEX_CHARGING_CUSTOMER_PORTAL_ENABLED:'false',
    GRIDEX_CHARGING_LINK_ENABLED:'true',GRIDEX_CHARGING_API_ORIGIN:api,
    NEXT_PUBLIC_SUPABASE_URL:'https://auth.fixture.invalid',
    GRIDEX_CHARGING_SERVICE_KEY:Buffer.alloc(32,7).toString('base64url'),GRIDEX_CHARGING_SERVICE_KEY_ID:'fixture-key',
  };
  const previous = Object.fromEntries(Object.keys(environment).map(key=>[key,process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env,environment);
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const at = '2026-12-10T12:00:00.000Z';
  const sessions = new Map([['verified',{user:{id:subject,email_confirmed_at:at}}]]);
  const target = new Request(`https://web.fixture.invalid/mina-sidor/laddning/ordrar/${reference}`,{
    headers:{cookie:fixtureSessionCookie+'=verified'},
  });
  const {default:Page} = await import('../app/mina-sidor/laddning/[kind]/[reference]/page.tsx');
  await t.test('completed charging details render the measured kWh and SEK including VAT',async () => {
    globalThis.fetch=async (url,options)=>{
      assert.equal(url,`${api}/v1/gridex/charging/sessions/${reference}`);
      assert.equal(options.cache,'no-store');
      return Response.json({id:reference,accountId,vehicleId:accountId,plate:'DEMO01',status:'completed',createdAt:at,
        energyWh:12345,costIncludingVatMinor:1724});
    };
    const markup=renderToStaticMarkup(await withBrowserSession(target,sessions,()=>Page({params:Promise.resolve({kind:'sessioner',reference})})));
    assert.match(markup,/12,345\s*kWh · 17,24\s*kr inkl\. moms/);
  });
  const render = async (termsVersion,termsDocument,withdrawalDeadline='2026-12-24') => {
    globalThis.fetch = async (url,options) => {
      assert.equal(url,`${api}/v1/gridex/charging/orders/${reference}`);
      assert.equal(options.cache,'no-store');
      return Response.json({id:reference,accountId,vehicleId:null,plate:null,status:'paid',createdAt:at,withdrawalDeadline,
        agreement:{name:'Laddabonnemang',termsVersion,amountMinor:'37500',currency:'SEK',acceptedAt:at,termsDocument},
      });
    };
    return renderToStaticMarkup(await withBrowserSession(target,sessions,()=>Page({params:Promise.resolve({kind:'ordrar',reference})})));
  };
  const productionVersion = 'privat-2026-11-13-v5';
  const sandboxVersion = 'sandbox-private-2026-11-13-v5';
  const productionUrl = 'https://ladda.flexexa.com'+productionTermsEvidence.path;
  const production = await render(productionVersion,productionTermsEvidence);
  assert.ok(production.includes(productionTermsEvidence.sha256));
  assert.ok(production.includes('href="'+productionUrl+'"'));
  assert.match(production,/mailto:support@gridex.se/);
  assert.doesNotMatch(production,/bestallningar[?]order=/);
  process.env.GRIDEX_CHARGING_CUSTOMER_PORTAL_ENABLED='true';
  const enabled = await render(productionVersion,productionTermsEvidence);
  assert.ok(enabled.includes('https://ladda.gridex.se/bestallningar?order='+reference));
  const unknown = await render(productionVersion,productionTermsEvidence,null);
  assert.match(unknown,/Ångerfristen kan inte bekräftas här.*mailto:support@gridex.se/);
  assert.doesNotMatch(unknown,/bestallningar[?]order=/);
  const sandbox = await render(sandboxVersion,sandboxTermsEvidence);
  assert.doesNotMatch(sandbox,/bestallningar[?]order=/);
  process.env.GRIDEX_CHARGING_CUSTOMER_PORTAL_ENABLED='false';
  assert.ok(sandbox.includes(sandboxTermsEvidence.sha256));
  assert.match(sandbox,/Trafexa Nordic AB \(556855-4884\)/);
  assert.doesNotMatch(sandbox,/Läs godkända villkor|href="https:\/\/ladda\.flexexa\.com/);
  for (const invalid of [
    {...productionTermsEvidence,path:'https://outside.fixture.invalid'+productionTermsEvidence.path},
    {...productionTermsEvidence,sha256:'f'.repeat(64)},
    {...productionTermsEvidence,sha256:'not-a-sha256'},
    sandboxTermsEvidence,
  ]) {
    const markup = await render(productionVersion,invalid);
    assert.match(markup,/Avtalsuppgifter.*Laddabonnemang.*Accepterat av kunden/);
    assert.doesNotMatch(markup,/Dokumentets SHA-256|outside\.fixture\.invalid/);
    assert.ok(markup.includes('href="'+productionUrl+'"'));
  }

  await t.test('order history and details report only confirmed checkout failures',async () => {
    const {default:History} = await import('../app/mina-sidor/laddning/bestallningar/page.tsx');
    const historyPath = `/mina-sidor/laddning/bestallningar?account=${accountId}`;
    const historyRequest = new Request('https://web.fixture.invalid'+historyPath,{headers:target.headers});
    for (const [status,checkoutFailure,label] of [
      ['pending','expired','Betalningslänken har gått ut'],
      ['pending','async_payment_failed','Betalningen misslyckades'],
      ['pending','unknown','Betalning behandlas'],
      ['pending',undefined,'Betalning behandlas'],
      ['paid','expired','Betald'],
      ['refunded','async_payment_failed','Återbetald'],
    ]) {
      globalThis.fetch = async (input,options) => {
        const url = new URL(input);
        assert.equal(url.origin,api);
        assert.equal(options.cache,'no-store');
        const order = {id:reference,accountId,vehicleId:null,plate:null,status,createdAt:at,checkoutFailure,
          checkoutUrl:'https://payments.fixture.invalid/private'};
        if (url.pathname === '/v1/gridex/charging/orders') {
          assert.equal(url.search,'?account='+accountId);
          return Response.json({accountId,orders:[order],page:{hasMore:false,nextCursor:null}});
        }
        assert.equal(url.pathname,`/v1/gridex/charging/orders/${reference}`);
        return Response.json(order);
      };
      const history = await withBrowserSession(historyRequest,sessions,async () => {
        const page = await History({searchParams:Promise.resolve({account:accountId})});
        const stream = await renderToReadableStream(page);
        await stream.allReady;
        return new Response(stream).text();
      });
      const detail = await withBrowserSession(target,sessions,()=>Page({params:Promise.resolve({kind:'ordrar',reference})}));
      for (const markup of [history,renderToStaticMarkup(detail)]) {
        assert.ok(markup.includes(label),label);
        assert.doesNotMatch(markup,/payments\.fixture\.invalid/);
      }
    }
  });
});
