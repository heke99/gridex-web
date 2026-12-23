import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { defaultMobileConfig } from '../packages/mobile-foundation/src/mobileConfig.ts';
import {productionTermsEvidence,sandboxTermsEvidence} from './fixtures/charging-terms-evidence.mjs';

import {formatChargingSession} from '../packages/mobile-foundation/src/chargingOverview.ts';

test('charging history preserves zero, signed credits and missing or restricted figures',()=>{
  const text=(energyWh,costIncludingVatMinor,status='completed')=>
    formatChargingSession({status,energyWh,costIncludingVatMinor}).replaceAll('\u00a0',' ');
  assert.equal(text(0,0),'0 kWh · 0,00 kr inkl. moms');
  assert.equal(text(1,-1),'0,001 kWh · −0,01 kr inkl. moms');
  assert.equal(text(12345,null),'12,345 kWh · Kostnad saknas');
  assert.equal(text(500),'0,5 kWh');
  assert.equal(text(null,0),'Mätvärde saknas');
  assert.equal(text(-1,20),'Mätvärde saknas');
  assert.equal(text(12345,1724,'charging'),'');
});

const spec = JSON.parse(await readFile(new URL('../docs/charging/mobile-v1.openapi.json', import.meta.url), 'utf8'));
const schemas = JSON.parse(JSON.stringify(spec.components.schemas).replaceAll('#/components/schemas/', '#/$defs/'));
const ajv = new Ajv2020({ allowUnionTypes:true });
addFormats(ajv);
const validation = name => ajv.compile({ $defs:schemas, $ref:'#/$defs/' + name });
const assertSchema = (name, value) => {
  const validate = validation(name);
  assert.ok(validate(value), JSON.stringify(validate.errors));
};

const path = '/api/mobile/customer/charging';
const apiPath = '/v1/gridex/charging';
const authOrigin = 'https://auth.charging.fixture.invalid';
const apiOrigin = 'https://api.charging.fixture.invalid';
const subject = '11111111-1111-4111-8111-111111111111';
const account = '22222222-2222-4222-8222-222222222222';
const foreignAccount = 'abcdefab-3333-4333-8333-333333333333';
const reference = '44444444-4444-4444-8444-444444444444';
const vehicle = '55555555-5555-4555-8555-555555555555';
const installation = 'ios/preview/se.gridex.fixture/1.2.3/4/18.0';
const token = 'isolated_customer_token_0123456';
const secret = Buffer.alloc(32,7);
const createdAt = '2026-12-01T10:00:00.000Z';
const uuid4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const chargingRequestId = '95dd3ee3-4ad0-419e-8e90-458fc0506dc0';
const untrustedRequestId = '00949a68-dc54-4026-bf82-ead708bb5d7a';
const order = { accountId:account,id:reference,vehicleId:null,plate:null,status:'paid',createdAt };
const session = { id:reference,vehicleId:vehicle,status:'completed',createdAt,energyWh:12345,costIncludingVatMinor:1724 };
const overview = {
  accountId:account,accounts:[{id:account,kind:'personal',name:'Testkund'}],
  vehicles:[{id:vehicle,plate:'TEST123',verified:true}],
  subscriptions:[{id:reference,vehicleId:vehicle,contract:'active',billing:'paid',endsAt:createdAt}],
  sessions:[session],page:{hasMore:false,nextCursor:null},
};
const orders = { accountId:account,orders:[order],page:{hasMore:true,nextCursor:'fixture_next_page'} };

function mobileRequest(route, headers = {authorization:'Bearer ' + token,'X-Gridex-App':installation}) {
  return new Request('https://web.charging.fixture.invalid' + path + route,{headers});
}

test('charging OpenAPI documents the private read operations and validates the order example', () => {
  assert.deepEqual(Object.keys(spec.paths),[
    path+'/overview',path+'/orders',path+'/vehicles',path+'/roaming-cost-periods',
    path+'/roaming-cost-periods/{month}/vehicle-totals',path+'/roaming-cost-periods/{month}/unassigned',
    path+'/invoices',path+'/home-settlements',path+'/orders/{reference}',path+'/sessions/{reference}',
  ]);
  assert.deepEqual(spec.security,[{gridexSession:[]}]);
  for (const route of Object.values(spec.paths)) {
    assert.deepEqual(Object.keys(route),['get']);
    assert.deepEqual(Object.keys(route.get.responses),['200','400','401','403','404','409','426','503']);
  }
  assert.equal(spec.components.parameters.RequiredAccount.required,true);
  assert.equal(spec.components.headers.RequestId.schema.format,'uuid');
  assertSchema('OrdersResponse',spec.paths[path+'/orders'].get.responses['200'].content['application/json'].example);
});

test('mobile charging routes revalidate Auth and use the exact signed order account on every read', async t => {
  const environment = {
    NEXT_PUBLIC_SUPABASE_URL: authOrigin,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture-publishable-key',
    GRIDEX_CHARGING_LINK_ENABLED: 'true',
    GRIDEX_MOBILE_CHARGING_ENABLED: 'true',
    GRIDEX_MOBILE_CHARGING_BUILDS: 'ios/preview/se.gridex.fixture/1.2.3/4',
    GRIDEX_MOBILE_CONFIG_ENABLED: 'false',
    GRIDEX_MOBILE_VERSION_POLICY_ENABLED: 'false',
    GRIDEX_MOBILE_RELEASE_MANIFEST: '',
    GRIDEX_MOBILE_RELEASE_PUBLIC_KEY: '',
    GRIDEX_CHARGING_API_ORIGIN: apiOrigin,
    GRIDEX_CHARGING_SERVICE_KEY: secret.toString('base64url'),
    GRIDEX_CHARGING_SERVICE_KEY_ID: 'fixture-key',
  };
  const prior = Object.fromEntries(Object.keys(environment).map(key => [key,process.env[key]]));
  const priorFetch = globalThis.fetch;
  const priorInfo = console.info;
  const traces = [];
  console.info = (message,...args) => {
    if (typeof message === 'string' && message.startsWith('{"event":"gridex_charging_upstream"')) traces.push(JSON.parse(message));
    else priorInfo(message,...args);
  };
  Object.assign(process.env,environment);
  t.after(() => {
    globalThis.fetch = priorFetch;
    console.info = priorInfo;
    for (const [key,value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const calls = [];
  let signedResponse;
  let authUser = { id:subject,email_confirmed_at:createdAt };
  globalThis.fetch = async (input, init) => {
    const request = new Request(input,init);
    const url = new URL(request.url);
    calls.push(url.origin+url.pathname);
    if (url.href === authOrigin+'/auth/v1/user') {
      assert.equal(request.headers.get('authorization'),'Bearer '+token);
      return authUser ? Response.json(authUser) : Response.json({message:'Session missing'},{status:401});
    }
    assert.equal(url.origin,apiOrigin,'the fixture forbids all other network destinations');
    assert.match(url.pathname,/^\/v1\/gridex\/charging\/(overview|vehicles|roaming-cost-periods(?:\/2026-10\/(?:vehicle-totals|unassigned))?|invoices|home-settlements|orders(?:\/[a-f0-9-]+)?|sessions\/[a-f0-9-]+)$/);
    const [header,payload,signature] = request.headers.get('authorization').slice(7).split('.');
    assert.equal(signature,createHmac('sha256',secret).update(header+'.'+payload).digest('base64url'));
    const assertion = JSON.parse(Buffer.from(payload,'base64url').toString());
    assert.equal(assertion.sub,subject);
    assert.equal(assertion.op,'charging.read');
    assert.equal(assertion.target,url.pathname+url.search);
    assert.equal(request.headers.get('origin'),null);
    assert.equal(request.headers.get('x-request-id'),null);
    return signedResponse(url);
  };
  const orderRoute = (await import('../app/api/mobile/customer/charging/orders/route.ts')).GET;
  const vehiclesRoute = (await import('../app/api/mobile/customer/charging/vehicles/route.ts')).GET;
  const fleetCostsRoute = (await import('../app/api/mobile/customer/charging/roaming-cost-periods/route.ts')).GET;
  const fleetVehicleCostsRoute = (await import('../app/api/mobile/customer/charging/roaming-cost-periods/[month]/vehicle-totals/route.ts')).GET;
  const fleetUnassignedCostsRoute = (await import('../app/api/mobile/customer/charging/roaming-cost-periods/[month]/unassigned/route.ts')).GET;
  const invoicesRoute = (await import('../app/api/mobile/customer/charging/invoices/route.ts')).GET;
  const homeSettlementsRoute = (await import('../app/api/mobile/customer/charging/home-settlements/route.ts')).GET;
  const overviewRoute = (await import('../app/api/mobile/customer/charging/overview/route.ts')).GET;
  const detailRoute = (await import('../app/api/mobile/customer/charging/[kind]/[reference]/route.ts')).GET;
  const reply = async (response, status, schema) => {
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.match(response.headers.get('x-request-id'),uuid4);
    const body = await response.json();
    assertSchema(schema,body);
    return body;
  };

  await t.test('rejects invalid input and unsupported clients before making an upstream request', async () => {
    for (const query of ['',`?account=${account}&account=${account}`,`?account=${account}&cursor=invalid%20cursor`,`?account=${account}&user=${subject}`]) {
      await reply(await orderRoute(mobileRequest('/orders'+query)),400,'Error');
    }
    await reply(await orderRoute(mobileRequest('/orders?account='+account,{'X-Gridex-App':installation})),401,'Error');
    await reply(await orderRoute(mobileRequest('/orders?account='+account,{authorization:'Bearer '+token})),404,'Error');
    assert.deepEqual(calls,[]);

    authUser = null;
    await reply(await orderRoute(mobileRequest('/orders?account='+account)),401,'Error');
    assert.deepEqual(calls,[authOrigin+'/auth/v1/user']);
    authUser = { id:subject,email_confirmed_at:createdAt };
  });

  await t.test('projects a private, ordered page and preserves the exact cursor and account', async () => {
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+'/orders?account='+account+'&cursor=previous_page');
      return Response.json({ ...orders, orders:[{...order,checkoutUrl:'https://private.fixture.invalid',purchaseSnapshot:{email:'test@example.invalid'}}] });
    };
    const body = await reply(await orderRoute(mobileRequest('/orders?account='+account+'&cursor=previous_page')),200,'OrdersResponse');
    assert.deepEqual(body.data.charging,orders);
  });

  await t.test('denial, missing link, invalid cursor and cross-account responses expose no order data', async () => {
    const query = '/orders?account='+account;
    for (const [status,upstream,code] of [
      [403,'charging_access_denied','charging_access_denied'],
      [409,'charging_link_required','charging_link_required'],
      [400,'INVALID_CURSOR','charging_cursor_invalid'],
      [500,'INTERNAL_ERROR','charging_unavailable'],
    ]) {
      signedResponse = () => Response.json({error:upstream,private:'provider detail'},{status});
      const body = await reply(await orderRoute(mobileRequest(query)),status === 500 ? 503 : status,'Error');
      assert.deepEqual(body,{code});
    }
    for (const payload of [
      {...orders,accountId:foreignAccount},
      {...orders,orders:[{...order,accountId:foreignAccount}]},
      {...orders,orders:[order,order]},
      {...orders,page:{hasMore:true,nextCursor:null}},
    ]) {
      signedResponse = () => Response.json(payload);
      assert.deepEqual(await reply(await orderRoute(mobileRequest(query)),503,'Error'),{code:'charging_unavailable'});
    }
  });

  await t.test('overview and existing detail routes match their published response contracts', async () => {
    signedResponse = () => Response.json(overview);
    assert.deepEqual((await reply(await overviewRoute(mobileRequest('/overview')),200,'OverviewResponse')).data.charging,overview);
    signedResponse = url => url.pathname.includes('/orders/') ? Response.json(order)
      : Response.json({...session,accountId:account,plate:'TEST123'});
    const detail = (kind) => detailRoute(mobileRequest('/'+kind+'/'+reference),{params:Promise.resolve({kind,reference})});
    assert.deepEqual((await reply(await detail('orders'),200,'OrderDetailResponse')).data.charging,{...order,energyWh:null});
    await reply(await detail('sessions'),200,'SessionDetailResponse');
  });

  await t.test('scoped order history and detail only project the stored failure for pending orders', async () => {
    for (const [status,checkoutFailure,visible] of [
      ['pending','expired',true],['pending','async_payment_failed',true],['pending','unknown',false],
      ['pending',{status:'expired'},false],['paid','expired',false],['refunded','async_payment_failed',false],['blocked','expired',false],
    ]) {
      const row = {...order,status,checkoutFailure,checkoutUrl:'https://payments.fixture.invalid/private'};
      signedResponse = url => url.pathname.endsWith('/orders') ? Response.json({...orders,orders:[row]}) : Response.json(row);
      const list = await reply(await orderRoute(mobileRequest('/orders?account='+account)),200,'OrdersResponse');
      const detail = await reply(await detailRoute(mobileRequest('/orders/'+reference),{
        params:Promise.resolve({kind:'orders',reference}),
      }),200,'OrderDetailResponse');
      const expected = {...order,status,...(visible ? {checkoutFailure} : {})};
      assert.deepEqual(list.data.charging.orders,[expected]);
      assert.deepEqual(detail.data.charging,{...expected,energyWh:null});
    }
  });

  await t.test('exposes stored order agreement and only links exact verified terms versions', async () => {
    const { chargingOrderTermsDocument } = await import('../packages/mobile-foundation/src/chargingOverview.ts');
    const agreement = {
      name:'Accepterat laddabonnemang',amountMinor:'166000',currency:'SEK',
      termsVersion:'privat-2026-11-13-v5',acceptedAt:'2026-11-30T09:00:00.000Z',confirmedAt:createdAt,
    };
    const params = Promise.resolve({kind:'orders',reference});
    const loadOrder = () => detailRoute(mobileRequest('/orders/'+reference),{params});
    signedResponse = () => Response.json({
      ...order,agreement:{...agreement,acceptedBy:'fixture-private',stripePriceId:'fixture-private',termsUrl:'https://fixture.invalid'},
    });
    const body = await reply(await loadOrder(),200,'OrderDetailResponse');
    assert.deepEqual(body.data.charging,{...order,energyWh:null,agreement});
    assert.deepEqual(chargingOrderTermsDocument(agreement.termsVersion),{
      url:'https://ladda.flexexa.com/terms/privat-2026-11-13-v5.pdf',
      issuerName:'Trafexa Nordic AB',registrationNumber:'556855-4884',
    });
    for (const version of ['sandbox-private-2026-11-13-v5','future-terms','../privat-2026-11-13-v5']) {
      assert.equal(chargingOrderTermsDocument(version),null);
    }

    signedResponse = () => Response.json({...order,status:'pending',agreement});
    assert.deepEqual((await reply(await loadOrder(),200,'OrderDetailResponse')).data.charging,{...order,status:'pending',energyWh:null});
    signedResponse = () => Response.json({...session,accountId:account,plate:null,agreement});
    const sessionResponse = await detailRoute(mobileRequest('/sessions/'+reference),{params:Promise.resolve({kind:'sessions',reference})});
    assert.deepEqual((await reply(sessionResponse,200,'SessionDetailResponse')).data.charging,{...session,accountId:account,plate:null});

    for (const invalid of [{...agreement,acceptedAt:null},{...agreement,amountMinor:166000},{...agreement,termsVersion:' '}]) {
      signedResponse = () => Response.json({...order,agreement:invalid});
      assert.deepEqual(await reply(await loadOrder(),503,'Error'),{code:'charging_unavailable'});
    }
  });

  await t.test('returns immutable v5 terms evidence and drops incompatible evidence only', async () => {
    const agreement = {name:'Laddabonnemang v5',amountMinor:'37500',currency:'SEK',acceptedAt:createdAt};
    const readOrder = () => detailRoute(mobileRequest('/orders/'+reference),{params:Promise.resolve({kind:'orders',reference})});
    for (const [termsVersion,termsDocument] of [
      ['privat-2026-11-13-v5',productionTermsEvidence],
      ['sandbox-private-2026-11-13-v5',sandboxTermsEvidence],
    ]) {
      signedResponse = () => Response.json({...order,agreement:{
        ...agreement,termsVersion,termsDocument:{...termsDocument,providerReference:'fixture-private'},
      }});
      const body = await reply(await readOrder(),200,'OrderDetailResponse');
      assert.deepEqual(body.data.charging.agreement,{...agreement,termsVersion,termsDocument});
    }

    for (const [termsVersion,termsDocument] of [
      ['privat-2026-11-13-v5',{...productionTermsEvidence,path:'/terms/../private.pdf'}],
      ['privat-2026-11-13-v5',{...productionTermsEvidence,sha256:'malformed'}],
      ['privat-2026-11-13-v5',{...productionTermsEvidence,sha256:sandboxTermsEvidence.sha256}],
      ['privat-2026-11-13-v5',{...productionTermsEvidence,issuerOrganizationNumber:'556855-0000'}],
      ['privat-2026-11-12-v4',productionTermsEvidence],
      ['future-version',sandboxTermsEvidence],
    ]) {
      signedResponse = () => Response.json({...order,agreement:{...agreement,termsVersion,termsDocument}});
      const body = await reply(await readOrder(),200,'OrderDetailResponse');
      assert.deepEqual(body.data.charging.agreement,{...agreement,termsVersion});
    }
  });

  await t.test('projects customer lifecycle evidence with distinct end dates and closed refunds', async () => {
    const subscription = overview.subscriptions[0];
    const cancellation = {
      status:'review_required',requestedAt:createdAt,requestedEndAt:'2027-01-02T00:00:00.000Z',
      confirmedEndAt:'2027-01-01T00:00:00.000Z',
    };
    const overviewQuery = '/overview?account='+account;
    signedResponse = () => Response.json({
      ...overview,subscriptions:[{...subscription,cancellation:{...cancellation,paymentReference:'fixture-private'}}],
    });
    const withCancellation = await reply(await overviewRoute(mobileRequest(overviewQuery)),200,'OverviewResponse');
    assert.deepEqual(withCancellation.data.charging,{...overview,subscriptions:[{...subscription,cancellation}]});

    for (const invalid of [{status:'confirmed',requestedAt:createdAt},{status:'pending',requestedEndAt:createdAt}]) {
      signedResponse = () => Response.json({...overview,subscriptions:[{...subscription,cancellation:invalid}]});
      assert.deepEqual(await reply(await overviewRoute(mobileRequest(overviewQuery)),503,'Error'),{code:'charging_unavailable'});
    }

    const withdrawal = {
      status:'closed',receivedAt:createdAt,decidedAt:createdAt,cancellationConfirmedAt:createdAt,
      closedAt:createdAt,refundedAmountMinor:'5001',
    };
    const detail = (kind) => detailRoute(mobileRequest('/'+kind+'/'+reference),{params:Promise.resolve({kind,reference})});
    signedResponse = () => Response.json({
      ...order,withdrawal:{...withdrawal,refundId:'fixture-private',consumerName:'fixture-private'},
    });
    assert.deepEqual((await reply(await detail('orders'),200,'OrderDetailResponse')).data.charging,{
      ...order,energyWh:null,withdrawal,
    });

    const pending = {status:'refund_pending',receivedAt:createdAt,cancellationConfirmedAt:createdAt};
    signedResponse = () => Response.json({...order,withdrawal:pending});
    assert.deepEqual((await reply(await detail('orders'),200,'OrderDetailResponse')).data.charging,{
      ...order,energyWh:null,withdrawal:pending,
    });
    signedResponse = () => Response.json({...order,withdrawal:{...pending,refundedAmountMinor:'5001'}});
    assert.deepEqual(await reply(await detail('orders'),503,'Error'),{code:'charging_unavailable'});
    signedResponse = () => Response.json({...session,accountId:account,plate:null,withdrawal});
    assert.deepEqual((await reply(await detail('sessions'),200,'SessionDetailResponse')).data.charging,{
      ...session,accountId:account,plate:null,
    });
  });

  await t.test('reads scoped vehicles and projects only public vehicle fields', async () => {
    const vehiclePage = {accountId:account,items:[{id:vehicle,plate:'TEST123',verified:true}],nextCursor:null};
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+'/vehicles?account='+account+'&cursor=previous_page');
      return Response.json({...vehiclePage,items:[{...vehiclePage.items[0],verificationRef:'fixture-private',providerVehicleId:'fixture-private'}]});
    };
    const query = '/vehicles?account='+account+'&cursor=previous_page';
    assert.deepEqual((await reply(await vehiclesRoute(mobileRequest(query)),200,'VehiclesResponse')).data.charging,vehiclePage);

    signedResponse = () => Response.json({error:'INVALID_CURSOR'},{status:400});
    assert.deepEqual(await reply(await vehiclesRoute(mobileRequest(query)),400,'Error'),{code:'charging_cursor_invalid'});
    signedResponse = () => Response.json({...vehiclePage,accountId:foreignAccount});
    assert.deepEqual(await reply(await vehiclesRoute(mobileRequest(query)),503,'Error'),{code:'charging_unavailable'});
  });

  await t.test('forwards a canonical fleet month and retains exact sealed amounts', async () => {
    const { formatChargingFleetAmount, formatChargingFleetEnergy, formatChargingFleetRate } = await import('../packages/mobile-foundation/src/chargingOverview.ts');
    const period = {
      month:'2026-10',closedAt:createdAt,documentCount:'4',publicEnergyWh:'12009000',
      publicCostExcludingVatMinor:'-1234567890123456789012345',currency:'SEK',
    };
    const costPage = {accountId:account,items:[period],nextCursor:null};
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+'/roaming-cost-periods?account='+account+'&cursor=2026-11');
      return Response.json({...costPage,items:[{...period,invoiceId:'fixture-private',sealedBy:'fixture-private'}]});
    };
    const query = '/roaming-cost-periods?account='+account+'&cursor=';
    const body = await reply(await fleetCostsRoute(mobileRequest(query+'2026-11')),200,'FleetCostsResponse');
    assert.deepEqual(body.data.charging,costPage);
    signedResponse = () => Response.json({...costPage,items:[{...period,vehicleTotalsAvailable:true}]});
    assert.equal((await reply(await fleetCostsRoute(mobileRequest(query+'2026-11')),200,'FleetCostsResponse')).data.charging.items[0].vehicleTotalsAvailable,true);
    assert.equal(formatChargingFleetAmount(period.publicCostExcludingVatMinor),'−12\u00a0345\u00a0678\u00a0901\u00a0234\u00a0567\u00a0890\u00a0123,45\u00a0kr');
    assert.equal(formatChargingFleetEnergy(period.publicEnergyWh),'12\u00a0009\u00a0kWh');
    const rate = (wh,minor) => formatChargingFleetRate({publicEnergyWh:wh,publicCostExcludingVatMinor:minor});
    assert.equal(rate('0','1'),'Vägt snittpris saknas');
    assert.equal(rate('2000','-1'),'−0,01\u00a0kr/kWh');
    assert.equal(rate('2000','1'),'0,01\u00a0kr/kWh');
    assert.equal(rate('1000',period.publicCostExcludingVatMinor),formatChargingFleetAmount(period.publicCostExcludingVatMinor)+'/kWh');
    assert.equal(formatChargingFleetAmount('-1'),'−0,01\u00a0kr');
    assert.equal(formatChargingFleetEnergy('1001'),'1,001\u00a0kWh');

    const before = calls.length;
    await reply(await fleetCostsRoute(mobileRequest(query+'2026-13')),400,'Error');
    await reply(await fleetCostsRoute(mobileRequest(query+'2026-11&cursor=2026-10')),400,'Error');
    assert.equal(calls.length,before);

    signedResponse = () => Response.json({error:'charging_access_denied',private:'fixture detail'},{status:403});
    assert.deepEqual(await reply(await fleetCostsRoute(mobileRequest(query+'2026-11')),403,'Error'),{code:'charging_access_denied'});
    signedResponse = () => Response.json({...costPage,items:[{...period,publicCostExcludingVatMinor:500}]});
    assert.deepEqual(await reply(await fleetCostsRoute(mobileRequest(query+'2026-11')),503,'Error'),{code:'charging_unavailable'});
  });

  await t.test('binds signed vehicle costs to the exact account and month and preserves unassigned ledger totals', async () => {
    const month = '2026-10';
    const total = {
      documentCount:'10000000000000001',publicEnergyWh:'1000',publicCostExcludingVatMinor:'-123',
      weightedPublicCostExcludingVatMinorPerKwh:'-123',
    };
    const unassigned = {documentCount:'1',publicEnergyWh:'0',publicCostExcludingVatMinor:'-5',weightedPublicCostExcludingVatMinorPerKwh:null};
    const item = {vehicleId:vehicle,plate:null,...total};
    const page = {accountId:account,month,items:[item],unassigned,nextCursor:null};
    const query = '/roaming-cost-periods/'+month+'/vehicle-totals?account='+account+'&cursor=previous_page';
    const route = (requestedMonth = month, request = mobileRequest(query)) =>
      fleetVehicleCostsRoute(request,{params:Promise.resolve({month:requestedMonth})});
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+query);
      return Response.json({
        ...page,items:[{...item,evidenceId:'fixture-private'}],unassigned:{...unassigned,internalNote:'fixture-private'},
      });
    };
    assert.deepEqual((await reply(await route(),200,'FleetVehicleCostsResponse')).data.charging,page);

    signedResponse = () => Response.json({
      ...page,portalExportAvailable:true,unassignedItemsAvailable:true,portalUrl:'https://fixture.invalid/untrusted',
    });
    assert.deepEqual((await reply(await route(),200,'FleetVehicleCostsResponse')).data.charging,{
      ...page,portalExportAvailable:true,unassignedItemsAvailable:true,
    });

    const before = calls.length;
    await reply(await route('2026-13'),400,'Error');
    await reply(await route(month,mobileRequest(query+'&account='+foreignAccount)),400,'Error');
    assert.equal(calls.length,before);

    for (const invalid of [
      {...page,accountId:foreignAccount},
      {...page,month:'2026-09'},
      {...page,nextCursor:'too_short_page'},
      {...page,portalExportAvailable:'true'},
      {...page,items:[item,item]},
      {...page,items:[{...item,weightedPublicCostExcludingVatMinorPerKwh:null}]},
    ]) {
      signedResponse = () => Response.json(invalid);
      assert.deepEqual(await reply(await route(),503,'Error'),{code:'charging_unavailable'});
    }

    for (const [status,error,code] of [
      [400,'INVALID_CURSOR','charging_cursor_invalid'],
      [403,'charging_access_denied','charging_access_denied'],
      [404,'charging_item_not_found','charging_item_not_found'],
    ]) {
      signedResponse = () => Response.json({error,internalNote:'fixture-private'},{status});
      assert.deepEqual(await reply(await route(),status,'Error'),{code});
    }
  });

  await t.test('reads only sealed unassigned entries with exact account and month binding', async () => {
    const month = '2026-10';
    const cursor = 'previous_page';
    const endpoint = '/roaming-cost-periods/'+month+'/unassigned';
    const query = endpoint+'?account='+account+'&cursor='+cursor;
    const route = (requestedMonth=month, request=mobileRequest(query)) =>
      fleetUnassignedCostsRoute(request,{params:Promise.resolve({month:requestedMonth})});
    const item = {evidenceId:reference,revision:7,startsAt:String(Date.parse(month+'-18T10:00:00Z')),
      endsAt:String(Date.parse(month+'-18T11:00:00Z')),energyWh:'9007199254740991',publicCostExcludingVatMinor:'-9007199254740991'};
    const fullPage = Array.from({length:25},(_,index) => ({
      ...item,evidenceId:`44444444-4444-4444-8444-${String(index).padStart(12,'0')}`,
    }));
    const page = {accountId:account,month,items:[item],nextCursor:null};
    const firstQuery = endpoint+'?account='+account;
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+firstQuery);
      return Response.json({...page,items:fullPage,nextCursor:cursor});
    };
    const first = await reply(await route(month,mobileRequest(firstQuery)),200,'FleetUnassignedCostsResponse');
    assert.deepEqual(first.data.charging,{...page,items:fullPage,nextCursor:cursor});

    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+query);
      return Response.json({...page,items:[{...item,privateSource:'fixture-private'}],closeReference:'fixture-private'});
    };
    const response = await route();
    assert.equal(traces.at(-1).requestId,response.headers.get('x-request-id'));
    assert.deepEqual((await reply(response,200,'FleetUnassignedCostsResponse')).data.charging,page);

    const before = calls.length;
    await reply(await route('2026-13'),400,'Error');
    await reply(await route(month,mobileRequest(endpoint)),400,'Error');
    await reply(await route(month,mobileRequest(query+'&cursor=duplicate')),400,'Error');
    await reply(await route(month,mobileRequest(query+'&user='+subject)),400,'Error');
    await reply(await route(month,mobileRequest(query,{authorization:'Bearer '+token})),404,'Error');
    await reply(await route(month,mobileRequest(query,{'X-Gridex-App':installation})),401,'Error');
    assert.equal(calls.length,before);

    for (const [status,error,code] of [
      [400,'INVALID_CURSOR','charging_cursor_invalid'],
      [403,'charging_access_denied','charging_access_denied'],
      [404,'charging_item_not_found','charging_item_not_found'],
      [409,'charging_link_required','charging_link_required'],
    ]) {
      signedResponse = () => Response.json({error,internalNote:'fixture-private'},{status});
      assert.deepEqual(await reply(await route(),status,'Error'),{code});
    }

    for (const invalid of [
      {...page,accountId:foreignAccount},
      {...page,month:'2026-09'},
      {...page,items:[{...item,endsAt:item.startsAt}]},
      {...page,items:[{...item,revision:0}]},
      {...page,items:[{...item,startsAt:'Infinity'}]},
      {...page,items:[{...item,publicCostExcludingVatMinor:-1}]},
      {...page,items:[item,item]},
      {...page,nextCursor:'incomplete_page'},
      {...page,nextCursor:cursor,items:fullPage},
    ]) {
      signedResponse = () => Response.json(invalid);
      assert.deepEqual(await reply(await route(),503,'Error'),{code:'charging_unavailable'});
    }
  });

  await t.test('lists verified invoice metadata and revalidates the signed account on subsequent pages', async () => {
    const endpoint = '/invoices';
    const cursor = '2026-11.'+reference;
    const invoice = {subscriptionId:vehicle,month:'2026-10',issuer:'Trafexa Nordic AB',invoiceNumber:'SE-10020',status:'open'};
    const page = {accountId:foreignAccount,items:[invoice],nextCursor:'2026-10.'+vehicle};
    const scoped = endpoint+'?account='+foreignAccount.toUpperCase()+'&cursor='+cursor;
    const empty = {accountId:null,items:[],nextCursor:null};

    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+endpoint);
      return Response.json(empty);
    };
    const read = query => invoicesRoute(mobileRequest(query));
    assert.deepEqual((await reply(await read(endpoint),200,'ChargingInvoicesResponse')).data.charging,empty);

    const providerPage = {...page,providerAccount:'fixture-private',items:[{
      ...invoice,pdfUrl:'https://invoice.fixture.invalid/private.pdf',supplierReference:'fixture-private',
    }]};
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+endpoint);
      return Response.json(providerPage);
    };
    assert.deepEqual((await reply(await read(endpoint),200,'ChargingInvoicesResponse')).data.charging,page);
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+scoped.replace(foreignAccount.toUpperCase(),foreignAccount));
      return Response.json(providerPage);
    };
    const response = await read(scoped);
    assert.equal(traces.at(-1).requestId,response.headers.get('x-request-id'));
    assert.deepEqual((await reply(response,200,'ChargingInvoicesResponse')).data.charging,page);
    const servicePeriod = {startsAt:'2026-10-31T23:00:00.000Z',endsAt:'2026-11-30T23:00:00.000Z',amountMinor:'166000',discountMinor:'9000'};
    const paid = {...page,items:[{...invoice,status:'paid',servicePeriod}]};
    signedResponse = () => Response.json(paid);
    assert.deepEqual((await reply(await read(endpoint),200,'ChargingInvoicesResponse')).data.charging,paid);

    const before = calls.length;
    for (const invalid of [
      endpoint+'?cursor='+cursor,endpoint+'?account=invalid',scoped+'&account='+foreignAccount,
      scoped+'&cursor='+cursor,scoped+'&subject='+subject,scoped.replace('2026-11','2026-13'),
    ]) await reply(await read(invalid),400,'Error');
    await reply(await invoicesRoute(mobileRequest(endpoint,{'X-Gridex-App':installation})),401,'Error');
    await reply(await invoicesRoute(mobileRequest(endpoint,{authorization:'Bearer '+token})),404,'Error');
    assert.equal(calls.length,before);

    for (const invalid of [
      {...page,accountId:account},empty,{...page,nextCursor:cursor},{...page,nextCursor:'2026-12.'+vehicle},
      {...page,items:[invoice,invoice]},{...page,items:[{...invoice,issuer:'Unverified issuer'}]},
      {...page,items:[{...invoice,status:'void'}]},{...page,items:[{...invoice,invoiceNumber:' padded '}]},
    ]) {
      signedResponse = () => Response.json(invalid);
      assert.deepEqual(await reply(await read(scoped),503,'Error'),{code:'charging_unavailable'});
    }

    for (const [status,error,code] of [
      [400,'INVALID_CURSOR','charging_cursor_invalid'],
      [403,'charging_access_denied','charging_access_denied'],
      [409,'charging_link_required','charging_link_required'],
    ]) {
      signedResponse = () => Response.json({error,supplierReference:'fixture-private'},{status});
      assert.deepEqual(await reply(await read(scoped),status,'Error'),{code});
    }
  });

  await t.test('checks the mobile invoice feature and release policy before loading charging invoices', async t => {
    let config = defaultMobileConfig;
    const row = ({revision,effectiveAt,expiresAt,...document}) =>
      ({revision,base_revision:0,effective_at:effectiveAt,expires_at:expiresAt,document});
    const previousCache = globalThis.__incrementalCache;
    globalThis.__incrementalCache = {
      generateSimpleCacheKey: async key => key,
      get: async () => ({value:{kind:'FETCH',data:{body:JSON.stringify([row(config)])}}}),
    };
    process.env.GRIDEX_MOBILE_CONFIG_ENABLED = 'true';
    t.after(() => {
      if (previousCache === undefined) delete globalThis.__incrementalCache;
      else globalThis.__incrementalCache = previousCache;
      process.env.GRIDEX_MOBILE_CONFIG_ENABLED = 'false';
      process.env.GRIDEX_MOBILE_VERSION_POLICY_ENABLED = 'false';
    });

    const pauseStart = calls.length;
    const read = () => invoicesRoute(mobileRequest('/invoices'));
    const mobileConfig = (await import('../app/api/mobile/config/route.ts')).GET;
    const consult = async () => (await mobileConfig(mobileRequest('/config'))).json();
    assert.equal((await consult()).charging,'available');
    config = {...defaultMobileConfig,chargingPaused:true};
    const paused = await consult();
    assert.equal(paused.charging,undefined);
    assert.equal(paused.chargingModules,undefined);
    assert.equal((await read()).status,503);
    assert.equal((await overviewRoute(mobileRequest('/overview'))).status,503);
    assert.deepEqual(calls.slice(pauseStart),Array(2).fill(authOrigin+'/auth/v1/user'));
    const before = calls.length;
    for (const [invoices,status,code] of [
      ['disabled',403,'app_feature_disabled'],['maintenance',503,'app_feature_maintenance'],
    ]) {
      config = {...defaultMobileConfig,features:{...defaultMobileConfig.features,invoices}};
      assert.equal((await reply(await read(),status,'Error')).code,code);
    }
    const now = Date.now();
    const time = offset => new Date(now+offset).toISOString();
    const key = generateKeyPairSync('ed25519');
    const manifest = Buffer.from(JSON.stringify({
      schemaVersion:1,issuedAt:time(-1000),validUntil:time(60_000),
      releases:[{platform:'ios',channel:'preview',applicationId:'se.gridex.fixture',version:'1.2.3',build:'5',
        minimumOs:'18.0',maximumOs:null,availableAt:time(-2000),allEligibleStorefronts:true,
        artifactSha256:'a'.repeat(64),storeUrl:'https://testflight.apple.com/join/AB12AB12'}],
    }));
    process.env.GRIDEX_MOBILE_VERSION_POLICY_ENABLED = 'true';
    process.env.GRIDEX_MOBILE_RELEASE_PUBLIC_KEY = key.publicKey.export({type:'spki',format:'der'}).toString('base64url');
    process.env.GRIDEX_MOBILE_RELEASE_MANIFEST = JSON.stringify({
      payload:manifest.toString('base64url'),signature:sign(null,manifest,key.privateKey).toString('base64url'),
    });
    config = {...defaultMobileConfig,versionPolicies:[
      {platform:'ios',channel:'preview',minimum:{version:'1.2.3',build:'5'},recommended:null},
    ]};
    assert.equal((await reply(await read(),426,'UpdateRequired')).code,'app_update_required');
    assert.deepEqual(calls.slice(before),Array(3).fill(authOrigin+'/auth/v1/user'));
  });

  await t.test('reads the scoped calculated home base while preserving separate component states', async () => {
    const subscription = overview.subscriptions[0];
    const olderOverview = overview;
    const eligibleOverview = {...overview,subscriptions:[{...subscription,homeSettlementAvailable:true}]};
    signedResponse = () => Response.json(eligibleOverview);
    assert.deepEqual((await reply(await overviewRoute(mobileRequest('/overview')),200,'OverviewResponse')).data.charging,eligibleOverview);
    signedResponse = () => Response.json(olderOverview);
    assert.deepEqual((await reply(await overviewRoute(mobileRequest('/overview')),200,'OverviewResponse')).data.charging,olderOverview);

    const page = {
      accountId:account,subscriptionId:subscription.id,nextCursor:null,
      items:[
        {
          month:'2026-10',currency:'SEK',
          reimbursement:{status:'calculated',amountIncludingVatMinor:'-9007199254740991',energyWh:'10000'},
          surcharge:{status:'pending'},
        },
        {
          month:'2026-09',currency:'SEK',
          reimbursement:{status:'calculated',amountIncludingVatMinor:'0'},
          surcharge:{status:'calculated',amountExcludingVatMinor:'60',amountIncludingVatMinor:'75'},
        },
      ],
    };
    const query = '/home-settlements?account='+account+'&subscription='+subscription.id+'&cursor=2026-11';
    signedResponse = url => {
      assert.equal(url.pathname+url.search,apiPath+query);
      return Response.json({...page,items:page.items.map(item => ({
        ...item,sourceReferences:['fixture-private'],reimbursement:{...item.reimbursement,invoiceId:'fixture-private'},
      }))});
    };
    assert.deepEqual((await reply(await homeSettlementsRoute(mobileRequest(query)),200,'HomeSettlementsResponse')).data.charging,page);

    const before = calls.length;
    for (const invalid of [query+'&subscription='+vehicle,query.replace('2026-11','2026-13'),query.replace(subscription.id,'unverified')]) {
      await reply(await homeSettlementsRoute(mobileRequest(invalid)),400,'Error');
    }
    assert.equal(calls.length,before);

    for (const invalid of [
      {...page,accountId:foreignAccount},
      {...page,subscriptionId:vehicle},
      {...page,items:[...page.items].reverse()},
      {...page,nextCursor:'2026-09'},
      {...page,items:[{...page.items[0],reimbursement:{status:'calculated',amountIncludingVatMinor:'50'}}]},
    ]) {
      signedResponse = () => Response.json(invalid);
      assert.deepEqual(await reply(await homeSettlementsRoute(mobileRequest(query)),503,'Error'),{code:'charging_unavailable'});
    }
    signedResponse = () => Response.json({...page,items:[]});
    assert.deepEqual((await reply(await homeSettlementsRoute(mobileRequest(query)),200,'HomeSettlementsResponse')).data.charging,{...page,items:[]});
    signedResponse = () => Response.json({error:'charging_access_denied',private:'fixture-private'},{status:403});
    assert.deepEqual(await reply(await homeSettlementsRoute(mobileRequest(query)),403,'Error'),{code:'charging_access_denied'});
  });

  await t.test('preserves fleet capabilities when available and legacy fields when absent', async () => {
    const fleetOverview = {
      ...overview,
      accounts:[{...overview.accounts[0],kind:'business',canReadRoamingCostPeriods:true,canManageFleetVehicles:true}],
      vehiclesHasMore:true,
    };
    signedResponse = () => Response.json(fleetOverview);
    assert.deepEqual((await reply(await overviewRoute(mobileRequest('/overview')),200,'OverviewResponse')).data.charging,fleetOverview);
    for (const energyAccess of ['plan','next','none']) {
      const access = {...overview,accounts:[{...overview.accounts[0],energyAccess}]};
      signedResponse = () => Response.json(access);
      assert.deepEqual((await reply(await overviewRoute(mobileRequest('/overview')),200,'OverviewResponse')).data.charging,access);
    }
    assert.equal(validation('Account')({...overview.accounts[0],energyAccess:'control'}),false);
    const billing = {...fleetOverview,accounts:[{...fleetOverview.accounts[0],canManageFleetVehicles:false}]};
    signedResponse = () => Response.json(billing);
    assert.deepEqual((await reply(await overviewRoute(mobileRequest('/overview')),200,'OverviewResponse')).data.charging,billing);
    signedResponse = () => Response.json(overview);
    assert.deepEqual((await reply(await overviewRoute(mobileRequest('/overview')),200,'OverviewResponse')).data.charging,overview);
  });

  await t.test('shows an older active session independently of the selected history page', async () => {
    const active = {id:foreignAccount,vehicleId:vehicle,plate:'TEST123',status:'charging',createdAt:'2026-11-30T09:00:00.000Z'};
    const activeSessions = {items:[active],hasMore:false};
    const query = '/overview?account='+account+'&cursor=previous_page';
    signedResponse = url => {
      assert.equal(url.search,'?account='+account+'&cursor=previous_page');
      return Response.json({...overview,activeSessions:{...activeSessions,items:[{...active,providerSessionId:'fixture-private'}]}});
    };
    const body = await reply(await overviewRoute(mobileRequest(query)),200,'OverviewResponse');
    assert.deepEqual(body.data.charging,{...overview,activeSessions});

    for (const invalid of [{...activeSessions,items:[{...active,status:'completed'}]}, {...activeSessions,hasMore:true}]) {
      signedResponse = () => Response.json({...overview,activeSessions:invalid});
      assert.deepEqual(await reply(await overviewRoute(mobileRequest(query)),503,'Error'),{code:'charging_unavailable'});
    }
  });

  await t.test('joins server-issued trace IDs and drops client and malformed provider values', async () => {
    const traceRequest = () => mobileRequest('/orders?account='+account,{
      authorization:'Bearer '+token,'X-Gridex-App':installation,'X-Request-ID':untrustedRequestId,
    });
    const seen = new Set();
    async function checkTrace(response, status, upstreamId, upstreamStatus) {
      const requestId = response.headers.get('x-request-id');
      assert.notEqual(requestId,untrustedRequestId);
      assert.notEqual(requestId,chargingRequestId);
      assert.ok(!seen.has(requestId));
      seen.add(requestId);
      await reply(response,status,status === 200 ? 'OrdersResponse' : 'Error');
      assert.deepEqual(traces.at(-1),{
        event:'gridex_charging_upstream',requestId,chargingRequestId:upstreamId,operation:'charging.read',status:upstreamStatus,
      });
    }

    signedResponse = () => Response.json(orders,{headers:{'X-Request-ID':chargingRequestId}});
    await checkTrace(await orderRoute(traceRequest()),200,chargingRequestId,200);
    signedResponse = () => Response.json({error:'charging_access_denied'},{status:403,headers:{'X-Request-ID':chargingRequestId}});
    await checkTrace(await orderRoute(traceRequest()),403,chargingRequestId,403);
    signedResponse = () => Response.json({error:'charging_access_denied'},{status:403,headers:{'X-Request-ID':'recipient@example.invalid'}});
    await checkTrace(await orderRoute(traceRequest()),403,null,403);
    signedResponse = () => { throw Error('private upstream transport failure'); };
    await checkTrace(await orderRoute(traceRequest()),503,null,null);
  });
});
