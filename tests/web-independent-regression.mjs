import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import ts from 'typescript'
import nodeCrypto, { webcrypto } from 'node:crypto'
import * as zlib from 'node:zlib'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..');
function harness(file, boundaries = {}, globals = {}) {
  const states = [], refs = [], effects = []; let si = 0, ri = 0;
  const react = { useState(initial) { const i = si++; if (!(i in states)) states[i] = initial; return [states[i], value => states[i] = value]; }, useRef(initial) { const i = ri++; return refs[i] ??= {current: initial}; }, useEffect(fn) { effects.push(fn); }, useMemo(fn) { return fn(); } };
  const jsx = (type, props) => ({type, props});
  const mod = {exports:{}};
  const context = {module:mod,exports:mod.exports,require(name) { if(name==='react')return react; if(name==='react/jsx-runtime')return {jsx,jsxs:jsx}; if(name==='next/link')return {default:'a'}; if(name in boundaries)return boundaries[name]; throw Error('Unmocked boundary '+name); }, crypto:webcrypto,TextEncoder,window:{location:{search:'',origin:'https://example.invalid'}},console,...globals};
  const source = fs.readFileSync(root+'/'+file,'utf8');
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,context,{filename:file});
  return {states,effects,render(props) {
    si=ri=0;
    const root = mod.exports.default(props);
    return file === 'components/customer/CustomerPortalSelfService.tsx' ? root.type(root.props) : root;
  },exports:mod.exports};
}
function nodes(tree) { if(!tree||typeof tree!=='object')return []; return [tree,...[tree.props?.children].flat(Infinity).flatMap(nodes)]; }
function text(tree) { if(typeof tree==='string')return tree; if(!tree||typeof tree!=='object')return ''; return [tree.props?.children].flat(Infinity).map(text).join(' '); }
const event = {preventDefault(){}};
import { test } from 'node:test'
const policy=harness('lib/auth/passwordPolicy.ts').exports;
const safeRedirect=harness('lib/auth/safeRedirectPath.ts',{}, {URL}).exports;
const recoveryPath=harness('lib/auth/passwordRecoveryPath.ts',{'./safeRedirectPath':safeRedirect},{URLSearchParams}).exports;
const recoveryBoundaries={'@/lib/auth/passwordRecoveryPath':recoveryPath,'@/lib/auth/safeRedirectPath':safeRedirect};
const business=harness('lib/website/businessDate.ts').exports;
const customerDate=harness('packages/mobile-foundation/src/customerDate.ts').exports;
const customerDetails=harness('packages/mobile-foundation/src/customerDetails.ts').exports;
const display=harness('lib/customerPortal/display.ts',{
  '../../packages/mobile-foundation/src/customerDate':customerDate,
  '../../packages/mobile-foundation/src/customerDetails':customerDetails,
}).exports;
const writes=harness('lib/customerPortal/writeResponse.ts').exports;
const { NextResponse } = await import('next/server.js');
const httpSafety=harness('lib/ops/httpSafety.ts',{}, {AbortSignal,setTimeout}).exports;
const webBoundary=harness('lib/api/webBoundary.ts',{'next/server':{NextResponse},'../ops/httpSafety':httpSafety},{Headers,Response,TextDecoder,AbortSignal,URL}).exports;
const memory=()=>{const map=new Map();return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}};
const props={site:null,moveOutSites:[],userId:'test-user',latestUnreadNotificationId:'test-notification'};
const NotificationReadButton = () => null;
const portal=(response,storage=memory())=>harness('components/customer/CustomerPortalSelfService.tsx',{
 'next/navigation':{useRouter:()=>({refresh(){}})},'@/lib/website/businessDate':business,
 '@/lib/customerPortal/writeResponse':writes, '@/lib/ops/httpSafety':httpSafety, './NotificationReadButton':{default:NotificationReadButton},
},{sessionStorage:storage,fetch:async()=>response});
const ok=json=>({ok:true,json:async()=>json});
test('recovery hides only account existence, never delivery and rate-limit failures',async()=>{
 for(const error of [{status:500,code:'unexpected_failure',message:'Error sending recovery email to user'}, {status:429,code:'over_email_send_rate_limit',message:'Email rate limit exceeded for this user'},{status:404,code:'user_not_found',message:'User not found'}]){
 const h=harness('app/login/forgot-password/page.tsx',{...recoveryBoundaries,'@/lib/supabase/client':{createSupabaseBrowserClient:()=>({auth:{resetPasswordForEmail:async()=>({error})}})}});
 h.render();h.states[0]='test@example.invalid';await nodes(h.render()).find(n=>n.type==='form').props.onSubmit(event);
 assert.equal(h.states[1],error.code==='user_not_found');if(error.code!=='user_not_found')assert.ok(h.states[2]);
 }
});
test('support rejects excess input before RPC and preserves the complete allowed message',async()=>{
 let calls=0;
 const h=harness('app/api/support/public/route.ts',{'@/lib/website/checkoutRateLimit':{checkoutRateLimitResponse:assert.fail},'next/server':{NextResponse},'@/lib/api/webBoundary':webBoundary,'@/lib/supabase/service':{supabaseService:{rpc:async(_,args)=>{calls++;assert.equal(args.p_message.length,4000);return {data:'ticket',error:null}}}},'@/lib/security/rateLimit':{clientIpFromHeaders:()=>null,checkRateLimit:async()=>({allowed:true})},'@/lib/ops/client':{hashIp:()=>null},'node:crypto':nodeCrypto},{Headers});
 const payload={client_operation_id:webcrypto.randomUUID(),name:'Test',email:'test@example.invalid',subject:'Test',message:'A'.repeat(4001)};
 const request=()=>new Request('https://gridex.se/api/support/public',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://gridex.se'},body:JSON.stringify(payload)});
 assert.equal((await h.exports.POST(request())).status,400);assert.equal(calls,0);
 payload.message='A'.repeat(4000);assert.equal((await h.exports.POST(request())).status,200);assert.equal(calls,1);
});
test('support retries across remount with same ID and retains it for malformed success',async()=>{
 const storage=memory(),requests=[],payload={name:'Test',email:'test@example.invalid',subject:'Test',message:'Test'};
 for(let mount=0;mount<2;mount++){
 const h=harness('app/(public)/kundservice/KundserviceClient.tsx',{}, {sessionStorage:storage,FormData:class{get(k){return payload[k]}},fetch:async(_,r)=>{requests.push(JSON.parse(r.body));return ok({})}});
 await nodes(h.render({faqItems:[]})).find(n=>n.type==='form').props.onSubmit({...event,currentTarget:{reset(){throw Error('Must not reset')}}});
 assert.equal(h.states[0],'error');
 }
 assert.equal(requests[0].client_operation_id,requests[1].client_operation_id);assert.equal(storage.map.size,1);
});
test('facility form shows skipped, unchanged and updated results independently of overall sync success', async () => {
 for (const [facilityOutcome, expected] of [
  ['skipped', /ändringen hoppades över/],
  ['unchanged', /utan att någon ändring registrerades/],
  ['updated', /Anläggningsuppgifterna är uppdaterade/],
  [undefined, /Kunde inte bekräfta/],
 ]) {
  const h = portal(ok({ data: { ok: true, status: 'synced' }, queued: false, facilityOutcome }));
  const form = () => nodes(h.render(props)).find(node => node.type === 'form' && /Anläggningsuppgifter/.test(text(node)));
  await form().props.onSubmit(event);
  const result = nodes(form()).find(node => node.type?.name === 'Result');
  assert.match(text(result.type(result.props)), expected);
 }
});

test('a timed-out move report keeps its intent and ignores a late response', async () => {
 const storage = memory(), calls = [];
 const lateBody = Promise.withResolvers(), started = Promise.withResolvers();
 const controllers = [];
 let refreshes = 0;
 const h = harness('components/customer/CustomerPortalSelfService.tsx', {
  'next/navigation': { useRouter: () => ({ refresh() { refreshes++ } }) },
  '@/lib/website/businessDate': business, '@/lib/customerPortal/writeResponse': writes, '@/lib/ops/httpSafety': httpSafety,
  './NotificationReadButton':{default:NotificationReadButton},
 }, {
  sessionStorage: storage,
  AbortSignal: { timeout(ms) { assert.equal(ms, 20_000); const controller = new AbortController(); controllers.push(controller); return controller.signal; } },
  fetch: async (_path, options) => {
   calls.push(JSON.parse(options.body));
   assert.equal(options.signal, controllers.at(-1).signal);
   if (calls.length === 2) return ok({ ok: true, queued: false, moveOutReceipt: {
    completion_reference: 'move-receipt-1', status: 'submitted',
    facility_reference: 'wrong-site', requested_move_out_date: calls[1].move_out.move_out_date,
   } });
   if (calls.length > 2) return ok({ ok: true, queued: false, moveOutReceipt: {
    completion_reference: 'move-receipt-1', status: 'submitted',
    facility_reference: 'other-site', requested_move_out_date: calls[2].move_out.move_out_date,
   } });
   return { ok: true, json() { started.resolve(); return lateBody.promise; } };
  },
 });
 const site = { id: 'test-site', facilityId: 'test-facility', meteringPointId: null, gridAreaCode: null, priceAreaCode: null };
 const moveOutSites = [
  { reference: site.id, address: 'Testgatan 1', facilityId: site.facilityId },
  { reference: 'other-site', address: 'Andra gatan 2', facilityId: 'other-facility' },
 ];
 const render = () => h.render({ ...props, site, moveOutSites });
 const form = () => nodes(render()).find(n => n.type === 'form' && text(n).includes('flyttanmälan'));
 const select = nodes(form()).find(n => n.type === 'select');
 assert.equal(select.props.value, '');
 await form().props.onSubmit(event);
 assert.equal(calls.length, 0);
 select.props.onChange({ target: { value: 'other-site' } });
 assert.match(text(form()), /Andra gatan 2\s+· Anläggningsreferens\s+other-site/);
 const dateInput = () => nodes(form()).find(n => n.type === 'input' && n.props.type === 'date');
 const { min, max } = business.moveOutDateBounds();
 assert.equal(dateInput().props.min, min);
 assert.equal(dateInput().props.max, max);
 dateInput().props.onChange({ target: { value: '9999-01-01' } });
 await form().props.onSubmit(event);
 assert.equal(calls.length, 0);
 dateInput().props.onChange({ target: { value: min } });
 const first = form().props.onSubmit(event);
 await started.promise;
 assert.equal(calls[0].move_out.facility_reference, 'other-site');
 controllers[0].abort(new DOMException('Timeout', 'TimeoutError'));
 await first;
 const notice = () => { const node = nodes(form()).find(n => n.type?.name === 'Result'); return text(node.type(node.props)); };
 assert.match(notice(), /Försök igen med samma uppgifter/);
 assert.equal(nodes(form()).find(n => n.type === 'button' && n.props.type === 'submit').props.disabled, false);
 assert.equal(storage.map.size, 1);
 assert.equal(refreshes, 0);
 await form().props.onSubmit(event);
 assert.deepEqual(calls[1], calls[0]);
 assert.match(notice(), /Kvittot kunde inte bekräftas/);
 assert.equal(storage.map.size, 1);
 await form().props.onSubmit(event);
 assert.deepEqual(calls[2], calls[0]);
 lateBody.resolve({ ok: true, queued: false });
 await lateBody.promise;
 assert.equal(refreshes, 0);
 assert.equal(storage.map.size, 0);
 assert.match(notice(), /Flyttanmälan är skickad.*move-receipt-1.*other-site/);
});

test('invalid write responses keep retry identity and show error',async()=>{
 for(const response of [{ok:true,json:async()=>{throw SyntaxError()}},ok({}),ok({data:{status:'accepted'}})]){
 const storage=memory(),h=portal(response,storage);
 await nodes(h.render(props)).find(n=>n.type==='button'&&text(n).includes('Uppdatera Mina sidor')).props.onClick();
 assert.equal(h.states[1].kind,'error');assert.equal(storage.map.size,1);
 }
});
test('pending and rejected writes are never completed',async()=>{
 const pending=await writes.readCustomerWriteResponse(ok({data:{ok:false,status:'pending_review'},queued:false}));assert.equal(writes.pendingCustomerWrite(pending),true);
 await assert.rejects(writes.readCustomerWriteResponse(ok({data:{ok:false,status:'rejected'}})));
 assert.equal(writes.pendingCustomerWrite(await writes.readCustomerWriteResponse(ok({data:{ok:true,status:'accepted'}}))),false);
});
test('successful notification read removes unread banner',async()=>{
 const h=portal(ok({ok:true,queued:false}));
 const buttonProps=nodes(h.render(props)).find(n=>n.type===NotificationReadButton).props;
 const storage=memory(), requests=[];
 const button=harness('components/customer/NotificationReadButton.tsx',{
  '@/lib/customerPortal/writeResponse':writes, '@/lib/ops/httpSafety':httpSafety,
 },{sessionStorage:storage,AbortController,AbortSignal,fetch:async(_,options)=>{
  requests.push(JSON.parse(options.body));
  return ok({ok:true,queued:false,receipt:{notificationIds:[requests.length===1?'wrong':props.latestUnreadNotificationId],readAt:'2026-12-08T10:00:00Z'}});
 }});
 const press=()=>nodes(button.render(buttonProps)).find(n=>n.type==='button').props.onClick();
 await press();
 assert.match(text(h.render(props)),/Senaste meddelandet är oläst/);
 assert.match(text(button.render(buttonProps)),/Lässtatusen kunde inte bekräftas/);
 await press();
 assert.equal(requests[0].client_operation_id,requests[1].client_operation_id);
 assert.equal(text(h.render(props)).includes('Senaste meddelandet är oläst.'),false);
});
test('recovery state expires on signout',async()=>{
 let callback;
 const h=harness('app/login/reset-password/page.tsx',{...recoveryBoundaries,'next/navigation':{useRouter:()=>({})},'@/lib/auth/passwordPolicy':policy,'@/lib/supabase/client':{createSupabaseBrowserClient:()=>({auth:{getSession:async()=>({data:{session:{user:{}}},error:null}),onAuthStateChange:fn=>{callback=fn;return {data:{subscription:{unsubscribe(){}}}}}}})}}, {URLSearchParams});
 h.render();h.effects[0]();await Promise.resolve();assert.equal(h.states[0],'ready');callback('SIGNED_OUT',null);assert.equal(h.states[0],'expired');
});
test('profile password preserves input exactly',async()=>{
 let password;
 const h=harness('app/dashboard/profile/actions.ts',{'next/cache':{revalidatePath(){}},'next/navigation':{redirect:path=>{throw Error('REDIRECT '+path)}},'@/lib/supabase/server':{createSupabaseServerActionClient:async()=>({auth:{updateUser:async payload=>{password=payload.password;return {error:null}}}})},'@/lib/ops/client':{},'@/lib/customerPortal/profileChange':{},'@/lib/customerPortal/writeValidation':{},'@/lib/customerPortal/service':{},'@/lib/customerPortal/apiErrors':{},'@/lib/auth/passwordPolicy':policy});
 await assert.rejects(h.exports.updateCustomerPasswordAction({get:()=> ' Abcdef12! '}),/REDIRECT/);assert.equal(password,' Abcdef12! ');
});
test('invoice detail preserves opaque references containing percent signs',async()=>{
 let forwarded;
 const h=harness('app/api/web/customer/invoices/[id]/route.ts',{'@/lib/api/webBoundary':{webErrorResponse:()=>({status:400})},'@/lib/customerPortal/resourceRoute':{customerResourceResponse:async(_,id)=>{forwarded=id;return {status:200}}}});
 for(const id of ['invoice%2Fpart','invoice%reference']){await h.exports.GET({}, {params:Promise.resolve({id})});assert.equal(forwarded,id)}
});
test('dates use Swedish time, preserve calendar days and tolerate malformed dates and currencies',()=>{
 assert.equal(display.formatCustomerDate('2026-10-07T22:30:00Z'),'2026-10-08');
 assert.equal(display.formatCustomerDate('2026-01-07T23:30:00Z'),'2026-01-08');
 assert.equal(display.formatCustomerDate('2026-10-07'),'2026-10-07');
 for(const invalid of ['invalid-date','2026-02-30',null])assert.equal(display.formatCustomerDate(invalid),'—');
 assert.ok(display.formatCustomerCurrency(123.45,'invalid').includes('valuta saknas'));
});
test('beacon rejection uses fetch fallback without interrupting click',()=>{
 let fallback=0,callback=0;
 const h=harness('components/customer/EventLink.tsx',{}, {navigator:{sendBeacon:()=>false},Blob,fetch:async()=>{fallback++}});
 h.render({eventType:'customer.opened_document',children:'Test',onClick:()=>callback++}).props.onClick({});assert.equal(fallback,1);assert.equal(callback,1);
});
test('dashboard repair retains intent and does not reset while pending',async()=>{
 let resets=0;const ids=[];
 const h=harness('app/dashboard/error.tsx',{'@/lib/customerPortal/writeResponse':writes},{fetch:async(_,r)=>{ids.push(JSON.parse(r.body).client_operation_id);return ok({data:{ok:false,status:'pending_review'}})}});
 for(let i=0;i<2;i++)await nodes(h.render({retry:()=>resets++})).find(n=>n.type==='button').props.onClick();
 assert.equal(h.states[0],'pending');assert.equal(resets,0);assert.equal(ids[0],ids[1]);
});
test('dashboard retry re-fetches without a write; only confirmed repair retries the data read',async()=>{
 let retries=0,requests=0;
 const h=harness('app/dashboard/error.tsx',{'@/lib/customerPortal/writeResponse':writes},{fetch:async()=>{requests++;return ok({data:{ok:true,status:'linked',synced:{access_granted:true}}})}});
 const props={retry:()=>retries++};
 nodes(h.render(props)).find(n=>n.type==='button'&&text(n)==='Försök igen').props.onClick();
 assert.equal(retries,1);assert.equal(requests,0);
 await nodes(h.render(props)).find(n=>n.type==='button'&&text(n)==='Uppdatera kopplingen').props.onClick();
 assert.equal(retries,2);assert.equal(requests,1);
});

test('signup starts catalogue, checkout and Auth reads together and isolates their failures', async () => {
  const file = 'app/(public)/teckna-avtal/page.tsx'
  const source = fs.readFileSync(resolve(root, file), 'utf8')
  const boundaries = Object.fromEntries([...source.matchAll(/from ["']([^"']+)["']/g)].map(([, name]) => [name, {}]))
  const reads = Object.fromEntries(['catalogue', 'checkout', 'auth'].map(key => [key, Promise.withResolvers()]))
  const started = []
  const start = key => {
    started.push(key)
    return reads[key].promise
  }
  const SignupFlow = () => null
  Object.assign(boundaries, {
    '@/components/signup/SignupFlowClient': { default: SignupFlow },
    '@/lib/ops/client': { getOpsClientStatus: () => ({ configured: true, liveSignupEnabled: true }) },
    '@/lib/website/publicContractFeed': {
      loadWebsitePublicContractFeed: () => start('catalogue'),
      logWebsitePublicContractFeedError: () => {},
    },
    '@/lib/website/checkoutContextStore': { readWebsiteCheckoutContext: () => start('checkout') },
    '@/lib/supabase/server': { createSupabaseServerActionClient: async () => ({ auth: { getUser: () => start('auth') } }) },
    '@/lib/seo/publicMetadata': { publicMetadata: metadata => metadata },
    '@/lib/content/faq': { checkoutFaqItems: [] },
  })
  const h = harness(file, boundaries, { console: { error() {} } })
  boundaries['next/navigation'] = { redirect: url => { throw new Error(url) } }
  for (const key of ['offer','checkout']) {
    const direct = harness(file, boundaries)
    await assert.rejects(direct.render({ searchParams: Promise.resolve({ [key]: ['one','two'] }) }), /invalid_link/)
    assert.deepEqual(started, [])
  }
  const page = h.render({ searchParams: Promise.resolve({ checkout: 'synthetic-link' }) })
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.deepEqual(started, ['catalogue', 'checkout', 'auth'])
  } finally {
    for (const read of Object.values(reads)) read.reject(new Error('Synthetic unavailable dependency'))
  }
  const tree = await page
  assert.match(text(tree), /Checkout-länken kunde inte återställas/)
  const signup = nodes(tree).find(node => node.type === SignupFlow || node.type?.default === SignupFlow)
  assert.match(signup.props.contractsLoadError, /Vi kunde inte hämta aktuella elavtal/)
  assert.equal(signup.props.authenticationRequired, true)
  assert.equal(signup.props.canSubmit, false)
})

const cronAuth = harness('lib/integrations/auth.ts', { 'node:crypto': nodeCrypto }, {
  Buffer, process: { env: { CRON_SECRET: 'synthetic-cron-secret' } },
}).exports

test('scheduled job routes accept Vercel bearer with or without an independent manual secret', async () => {
  const paths = [
    ['customer-portal/onboarding/process', 'CUSTOMER_PORTAL_ONBOARDING_CRON_SECRET'],
    ['customer-portal/outbox/process', 'CUSTOMER_PORTAL_OUTBOX_CRON_SECRET'],
    ['customer-portal/notifications/reconcile', 'CUSTOMER_PORTAL_OUTBOX_CRON_SECRET'],
    ['webhooks/retry', 'WEBHOOK_RETRY_CRON_SECRET'],
  ]
  for (const [path, secretName] of paths) {
    for (const manual of [undefined, 'synthetic-manual-secret']) {
      const env = { CRON_SECRET: 'synthetic-cron-secret', [secretName]: manual,
        NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-key' }
      const process = { env }
      const auth = harness('lib/integrations/auth.ts', { 'node:crypto': nodeCrypto }, { Buffer, process }).exports
      let calls = 0
      const summaries = []
      const work = async () => { calls++; return {} }
      const route = harness(`app/api/internal/${path}/route.ts`, {
        'next/server': { NextResponse },
        '@/lib/integrations/auth': auth,
        '@/lib/ops/httpSafety': httpSafety,
        '@/lib/customerPortal/onboarding': { processPortalOnboardingJobs: work },
        '@/lib/customerPortal/authProfileSync': { processAuthProfileSyncJobs: work },
        '@/lib/website/submissionStore': { processWebsiteSubmissionReconciliationJobs: work },
        '@/lib/website/checkoutStatusReadback': { processWebsiteStatusWebhookJobs: work },
        '@/lib/customerPortal/outbox': { processPortalWriteOutbox: work },
        '@/lib/webhooks/retry': { processOpsWebhookRetries: work },
        '@supabase/supabase-js': { createClient: () => ({ from() {
          return { select() { return this }, is() { return this }, eq() { return this }, or() { return this },
            order() { return this }, async limit() { calls++; return { data: [], error: null } } }
        } }) },
      }, { process, AbortSignal, console: { error() {}, info(_, summary) { summaries.push({ ...summary }) } } }).exports
      const request = headers => new Request(`https://example.invalid/api/internal/${path}`, { headers })
      assert.equal((await route.GET(request({}))).status, 401)
      assert.equal((await route.GET(request({ authorization: 'Bearer wrong' }))).status, 401)
      assert.equal(calls, 0)
      assert.equal((await route.GET(request({ authorization: 'Bearer synthetic-cron-secret' }))).status, 200)
      assert.ok(calls > 0)
      if (path === 'customer-portal/onboarding/process') {
        assert.deepEqual(summaries, [{ runStatus: 'complete', failedJobs: 0 }])
      }
      if (manual) assert.equal((await route.GET(request({ 'x-cron-secret': manual }))).status, 200)
    }
  }
})

test('webhook retry RPC errors back off, eventually dead-letter and leave later rows runnable', async () => {
  let now = Date.parse('2026-11-22T12:00:00Z')
  const row = (id, offset) => ({
    id, event_id: id, event_type: 'invoice.issued', delivery_id: 'delivery-' + id,
    organization_reference: 'org', occurred_at: new Date(now).toISOString(), payload_hash: 'hash',
    payload: { event_id: id, event_type: 'invoice.issued' }, status: 'retryable_failure',
    attempt_count: 1, max_attempts: 3, next_attempt_at: new Date(now + offset).toISOString(),
  })
  const rows = [row('failing', -2), row('healthy', -1)]
  const calls = []
  let persistenceError = false
  const db = {
    async rpc(name, params) {
      assert.equal(name, 'apply_ops_domain_event_v2')
      calls.push(params.p_event_id)
      if (params.p_event_id === 'failing') return { error: new Error('synthetic RPC error') }
      rows[1].status = 'applied'
      return { data: [{ result: 'applied' }] }
    },
    from(table) {
      assert.equal(table, 'ops_webhook_events')
      const predicates = []
      let patch
      return {
        select() { return this },
        update(value) { patch = value; return this },
        eq(key, value) { predicates.push(row => row[key] === value); return this },
        lte(key, value) { predicates.push(row => row[key] !== null && row[key] <= value); return this },
        order() { return this },
        async limit(limit) { return { data: rows.filter(row => predicates.every(test => test(row))).slice(0, limit).map(row => ({ ...row })) } },
        async maybeSingle() {
          if (persistenceError) return { error: new Error('synthetic write failure') }
          const row = rows.find(row => predicates.every(test => test(row)))
          return { data: row ? Object.assign(row, patch) : null }
        },
      }
    },
  }
  const worker = harness('lib/webhooks/retry.ts', {
    '@/lib/supabase/service': { supabaseService: db },
    '@/lib/webhooks/opsWebhook': {
      parseOpsWebhookEnvelope: value => value,
      isSupportedOpsWebhookEventType: () => true,
      customerNotificationForEvent: () => null,
    },
  }, { Date: class extends Date { static now() { return now } constructor(value = now) { super(value) } }, console: { error() {} } }).exports
  const { processOpsWebhookRetries: process } = worker
  const first = await process({ limit: 1 })
  assert.equal(first.retryable_failures, 1)
  assert.equal(rows[0].attempt_count, 2)
  assert.ok(Date.parse(rows[0].next_attempt_at) > now)
  assert.equal((await process({ limit: 1 })).applied, 1)
  assert.deepEqual(calls, ['failing', 'healthy'])
  now = Date.parse(rows[0].next_attempt_at)
  persistenceError = true
  const route = harness('app/api/internal/webhooks/retry/route.ts', {
    'next/server': { NextResponse }, '@/lib/integrations/auth': cronAuth, '@/lib/webhooks/retry': worker,
  }, { process: { env: {} }, console: { error() {} } }).exports
  const request = () => new Request('https://example.invalid/api/internal/webhooks/retry', {
    headers: { authorization: 'Bearer synthetic-cron-secret' },
  })
  assert.equal((await route.GET(request())).status, 500)
  persistenceError = false
  const response = await route.GET(request())
  assert.equal(response.status, 200)
  assert.equal((await response.json()).permanent_failures, 1)
  assert.equal(rows[0].attempt_count, 3)
  assert.equal(rows[0].status, 'permanent_failure')
  assert.equal(rows[0].next_attempt_at, null)
  assert.equal((await process()).selected, 0)
})

test('checkout writes one row, rejects expired links and schedules protected cleanup', async () => {
  const instant = '2026-11-22T12:00:00.000Z'
  class FixedDate extends Date {
    constructor(value = instant) { super(value) }
    static now() { return Date.parse(instant) }
  }
  const calls = []
  let cleanupError = null
  const store = harness('lib/website/checkoutContextStore.ts', {
    'node:crypto': nodeCrypto,
    '@/lib/website/serverTokenSecret': {},
    '@supabase/supabase-js': {
      createClient: () => ({
        from(table) {
          assert.equal(table, 'website_checkout_contexts')
          return {
            insert: async row => { calls.push(['insert', row]); return { error: null } },
            delete: () => ({
              lte: async (field, value) => { calls.push(['delete', field, value]); return { error: cleanupError } },
            }),
            select: () => ({
              eq: () => ({
                gt: (field, value) => ({
                  async maybeSingle() {
                    calls.push(['read', field, value])
                    const row = { public_context: { selectedOffer: 'expired' }, expires_at: instant }
                    return { data: row.expires_at > value ? row : null, error: null }
                  },
                }),
              }),
            }),
          }
        },
      }),
    },
  }, { Date: FixedDate, process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic' } } }).exports
  const verification = { pricingSnapshotReference: 'snapshot_fixture', quoteReference: 'quote_fixture', status: 'valid', validatedAt: instant }
  const token = await store.createWebsiteCheckoutContext({ selectedOffer: 'offer_fixture' }, verification)
  assert.deepEqual(calls[0][1].public_context.verification, verification)
  assert.deepEqual(calls.map(([operation]) => operation), ['insert'])
  assert.equal(calls[0][1].expires_at, '2026-11-23T12:00:00.000Z')
  assert.equal(await store.readWebsiteCheckoutContext(token), null)
  assert.deepEqual(calls[1], ['read', 'expires_at', instant])

  const path = '/api/internal/checkout/contexts/cleanup'
  const route = harness(`app${path}/route.ts`, {
    '@/lib/integrations/auth': cronAuth,
    '@/lib/api/webBoundary': webBoundary,
    '@/lib/website/checkoutContextStore': store,
  }, { Buffer, process: { env: { CRON_SECRET: 'synthetic-cron-secret' } }, console: { error() {} } }).exports
  assert.equal((await route.GET(new Request(`https://example.invalid${path}`))).status, 401)
  assert.equal(calls.length, 2)
  const authorized = () => new Request(`https://example.invalid${path}`, { headers: { authorization: 'Bearer synthetic-cron-secret' } })
  const response = await route.GET(authorized())
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(calls[2], ['delete', 'expires_at', instant])
  cleanupError = { message: 'Synthetic database failure' }
  assert.equal((await route.GET(authorized())).status, 503)

  const config = JSON.parse(fs.readFileSync(resolve(root, 'vercel.json'), 'utf8'))
  assert.equal(config.crons.find(job => job.path === path).schedule, '*/10 * * * *')
})

test('a persisted quote handoff survives lost responses and preserves an exact attempt binding', async t => {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite()
  t.after(() => db.close())
  const migration = name => fs.readFileSync(resolve(root, `supabase/migrations/${name}.sql`), 'utf8')
  await db.exec(`create role anon; create role authenticated; create role service_role;
    ${migration('20260718160000_website_checkout_contexts')}
    ${migration('20261209203000_web_checkout_handoff_attempt')}`)
  const old = { kid: 'initial-fixture', key: 'synthetic-initial-checkout-secret' }
  const replacement = { kid: 'replacement-fixture', key: 'synthetic-rotated-checkout-secret' }
  let active = old
  let loseResponse = false
  const store = harness('lib/website/checkoutContextStore.ts', {
    'node:crypto': nodeCrypto,
    '@/lib/website/serverTokenSecret': { websiteServerSigningKeyring(purpose) {
      assert.equal(purpose, 'checkout-handoff')
      return { active, verification: [active, old] }
    } },
    '@supabase/supabase-js': { createClient: () => ({
      rpc(name, args) {
        assert.equal(name, 'gridex_prepare_checkout_handoff')
        return { abortSignal() { return this }, async single() {
          const { rows } = await db.query(`select * from gridex_prepare_checkout_handoff($1,$2,$3,$4,$5)`, Object.values(args))
          if (loseResponse) { loseResponse = false; return { data: null, error: { message: 'synthetic response lost' } } }
          return { data: rows[0], error: null }
        } }
      },
      from(table) {
        assert.equal(table, 'website_checkout_contexts')
        let where, value, cutoff
        return { select() { return this }, eq(column, input) { where = column; value = input; return this },
          gt(column, input) { assert.equal(column, 'expires_at'); cutoff = input; return this }, abortSignal() { return this },
          async maybeSingle() {
            assert.ok(['attempt_hash', 'token_hash'].includes(where))
            const { rows } = await db.query(`select * from website_checkout_contexts where ${where}=$1 and expires_at>$2`, [value, cutoff])
            return { data: rows[0] ?? null, error: null }
          } }
      },
    }) },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture' } } }).exports
  const { rows } = await db.query(`select has_function_privilege('authenticated',
    'public.gridex_prepare_checkout_handoff(text,uuid,text,text,jsonb)','execute') as allowed`)
  assert.equal(rows[0].allowed, false)
  const intent = { customerType: 'private', selectedOffer: 'offer-fixture', quoteAttemptId: '11111111-1111-4111-8111-111111111111',
    consumptionProfile: { annual_kwh: 1200, monthly_kwh: 100 }, location: { postalCode: '11220', city: 'Testort', address: 'Testgatan 1' },
    requestedStartMode: 'earliest_possible', requestedStartDate: null, resolutionToken: 'signed-area-fixture' }
  const context = { customerType: 'private', selectedOffer: 'offer-fixture', pricingPreview: { pricing_token: 'first-signed-quote' }, quoteContext: {} }
  const verification = { status: 'issued', pricingSnapshotReference: 'fixture', quoteReference: 'price-fixture', issuedAt: new Date().toISOString() }
  const signal = new AbortController().signal
  loseResponse = true
  await assert.rejects(store.prepareWebsiteCheckoutHandoff(intent, context, verification, signal), /storage failed/)
  const recovered = await store.readWebsiteCheckoutHandoff(intent, signal)
  assert.match(recovered.token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal((await store.readWebsiteCheckoutContext(recovered.token)).pricingPreview.pricing_token, 'first-signed-quote')
  active = replacement
  const before = await Promise.all([context, { ...context, pricingPreview: { pricing_token: 'another-signed-quote' } }]
    .map(input => store.prepareWebsiteCheckoutHandoff(intent, input, verification, signal)))
  assert.ok(before.every(item => item.token === recovered.token && item.context.pricingPreview.pricing_token === 'first-signed-quote'))
  for (const changed of [{ location: { ...intent.location, address: 'Testgatan 2' } }, { selectedOffer: 'other-offer' },
    { consumptionProfile: { ...intent.consumptionProfile, annual_kwh: 1500 } }, { resolutionToken: 'different-proof' }]) {
    assert.equal(await store.readWebsiteCheckoutHandoff({ ...intent, ...changed }, signal), null)
  }
  const saved = (await db.query('select token_hash from website_checkout_contexts')).rows
  assert.deepEqual(saved, [{ token_hash: nodeCrypto.createHash('sha256').update(recovered.token).digest('hex') }])
  await db.exec("update public.website_checkout_contexts set created_at=now()-interval '2 days', expires_at=now()-interval '1 day'")
  assert.equal(await store.readWebsiteCheckoutHandoff(intent, signal), null)
  const fresh = await store.prepareWebsiteCheckoutHandoff(intent, context, verification, signal)
  assert.notEqual(fresh.token, recovered.token)
  assert.equal(await store.readWebsiteCheckoutContext(recovered.token), null)
})

test('checkout handoff retries an OPS-verified quote without a separate snapshot write', async () => {
  const offer = { offer_reference: 'offer_fixture', price_options: [] }
  const quote = {
    version: 5,
    quote_attempt_id: '33333333-3333-4333-8333-333333333333',
    pricing_snapshot_reference: 'snapshot_fixture',
    ops_quote_reference: 'quote_fixture',
    resolution_id: 'resolution_fixture',
    price_area_code: 'SE3',
    requested_start_mode: 'earliest_possible',
    contract: { offer_reference: 'offer_fixture' },
    price_option_reference: 'option_fixture',
    area_price_reference: null,
    valid_until: '2026-11-22T12:00:00.000Z',
    selected_component_references: [],
  }
  const area = {
    resolution_id: quote.resolution_id,
    price_area_code: 'SE3',
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    quote_ready: true,
    price_area_assurance: {},
  }
  const renewedArea = { ...area, resolution_id: 'resolution_renewed', grid_area_code: 'renewed-grid' }
  let areaReads = 0
  let areaWrites = 0
  let checks = 0
  let snapshotWrites = 0
  const entirePricingToken = 'signed.' + 'x'.repeat(17_000)
  let opsValid = true
  let writeFailed = true
  let cachedHandoff = null
  let checkoutRate = { allowed: true }
  const rateLimitClock = class extends Date { static now() { return 100_000 } }
  const stored = []
  const boundaries = {
    'next/server': { NextResponse },
    '@/lib/api/webBoundary': webBoundary,
    '@/lib/website/checkoutAddress': harness('lib/website/checkoutAddress.ts').exports,
    '@/lib/security/rateLimit': { checkRateLimit: async () => checkoutRate, clientIpFromHeaders: () => '192.0.2.1' },
    '@/lib/website/checkoutRateLimit': harness('lib/website/checkoutRateLimit.ts', {}, { Date: rateLimitClock }).exports,
    '@/lib/ops/client': {
      fetchOpsPublicContractsSnapshot: async () => ({ contracts: [offer] }),
      fetchOpsWebsiteEnergyArea: async () => {
        areaReads++
        return {
          ...renewedArea, status: 'verified', valid_until: renewedArea.expires_at,
          capabilities: { pricing_ready: true, quote_ready: true },
          price_area_assurance: { price_area: 'SE3', unique_price_area_count: 1, status: 'verified' },
        }
      },
      validateOpsWebsiteQuote: async (input, signal) => {
        checks++
        assert.equal(input.quote_reference, quote.ops_quote_reference)
        assert.equal(input.resolution_id, quote.resolution_id)
        assert.ok(signal instanceof AbortSignal)
        return {
          valid: opsValid,
          price_option_reference: quote.price_option_reference,
          area_price_reference: quote.area_price_reference,
          valid_until: quote.valid_until,
        }
      },
    },
    '@/lib/website/customerType': {
      contractSupportsCustomerType: () => true,
      parseWebsiteCustomerType: () => 'private',
    },
    '@/lib/website/publicContractDisplay': { buildPublicContractDisplay: () => ({ onlineReady: true }) },
    '@/lib/website/priceOptionTerms': harness('lib/website/priceOptionTerms.ts').exports,
    '@/lib/website/checkoutPolicy': { matchesGridexWebsiteCheckoutPolicy: () => true },
    '@/lib/website/energyAreaToken': {
      verifyWebsiteEnergyAreaToken: ({ token }) => ({ ok: true, payload: token === 'renewed-area' ? renewedArea : area }),
      issueWebsiteEnergyAreaToken: () => ({ token: 'renewed-area' }),
    },
    '@/lib/website/energyAreaStore': { persistOpsEnergyAreaResolution: async () => { areaWrites++ } },
    '@/lib/website/pricingQuote': {
      MAX_WEBSITE_PRICING_TOKEN_LENGTH: 24_000,
      verifyWebsitePricingQuote: token => { assert.equal(token, entirePricingToken); return { ok: true } },
      validateWebsitePricingQuote: tokenInput => {
        assert.equal(tokenInput.token, entirePricingToken)
        return { ok: true, quote }
      },
      quoteToWebsitePricingPreview: () => ({}),
    },
    '@/lib/website/pricingSnapshotStore': {
      markWebsitePricingSnapshotValidated: async () => { snapshotWrites++; throw Error('Synthetic audit store outage') },
    },
    '@/lib/website/checkoutContextStore': {
      readWebsiteCheckoutHandoff: async intent => intent.location.address === 'a'.repeat(180) ? cachedHandoff : null,
      prepareWebsiteCheckoutHandoff: async () => null,
      createWebsiteCheckoutContext: async (context, receipt) => {
        if (writeFailed) throw Error('Synthetic context store outage')
        stored.push({ context, receipt })
        return 'synthetic-checkout'
      },
    },
    '@/lib/website/requestedStart': {
      parseRequestedStartSelection: () => ({ ok: true, value: { mode: 'earliest_possible' } }),
    },
    '@/lib/website/consumptionEstimator': {
      normalizeWebsiteConsumptionProfile: value => value,
      consumptionProfileMatchesMonthlyKwh: () => true,
    },
  }
  boundaries['@/lib/website/canonicalQuoteValidation'] = harness('lib/website/canonicalQuoteValidation.ts', boundaries).exports
  boundaries['@/lib/website/checkoutHandoffContext'] = harness('lib/website/checkoutHandoffContext.ts', boundaries).exports
  boundaries['@/lib/observability/apiPerformance'] = { observeApiOperation: (_name, operation) => operation(), observeCheckoutStep: (_name, operation) => operation() }
  const route = harness('app/api/checkout/context/route.ts', boundaries, { Date: rateLimitClock, Headers, AbortSignal, console: { error() {} } }).exports
  boundaries['@/lib/ops/errors'] = { opsRetryAfterHeaders: () => ({}) }
  const validation = harness('app/api/checkout/quote/validate/route.ts', {
    ...boundaries,
    '@/lib/website/canonicalQuoteValidation': {
      validateCanonicalWebsiteQuote: async input => {
        assert.equal(input.pricingToken, entirePricingToken)
        assert.equal(input.location.address, 'a'.repeat(180))
        return { ok: true, value: { quote, area: { resolutionId: 'resolution_fixture' }, opsValidation: { valid_until: quote.valid_until } } }
      },
    },
  }, { Headers }).exports
  const submit = (pricingToken = entirePricingToken, handler = route, address = ` ${'a'.repeat(180)} `) => handler.POST(new Request('https://example.invalid/api/checkout/context', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' },
    body: JSON.stringify({
      offer_reference: 'offer_fixture', pricing_token: pricingToken, resolution_token: 'synthetic-area',
      pricing_snapshot_reference: quote.pricing_snapshot_reference, quote_attempt_id: quote.quote_attempt_id,
      postal_code: '11122', city: 'Stockholm', address,
      estimated_monthly_kwh: 100, annual_consumption_kwh: 1200, consumption_profile: { annual_kwh: 1200 },
    }),
  }))

  checkoutRate = { allowed: false, source: 'shared', resetAt: 123_100 }
  const limited = await submit()
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('Retry-After'), '24')
  assert.deepEqual(await limited.json(), { error: 'För många försök. Vänta en stund och försök igen.' })

  checkoutRate = { allowed: false, source: 'unavailable', resetAt: 130_000 }
  const unavailable = await submit()
  assert.equal(unavailable.status, 503, 'checkout context must report limiter unavailability separately from customer quota')
  assert.equal(unavailable.headers.get('Retry-After'), '30')
  assert.equal(unavailable.headers.get('Cache-Control'), 'private, no-store')
  assert.match((await unavailable.json()).error, /tillfälligt/i)
  assert.equal(checks, 0)
  assert.equal(stored.length, 0)

  checkoutRate = { allowed: true }
  assert.equal((await submit()).status, 503)
  assert.equal(stored.length, 0)
  writeFailed = false
  const response = await submit()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { checkout_token: 'synthetic-checkout' })
  assert.equal(stored[0].context.quoteContext.address, 'a'.repeat(180))
  assert.equal(stored[0].receipt.pricingSnapshotReference, quote.pricing_snapshot_reference)
  assert.equal(stored[0].receipt.quoteReference, quote.ops_quote_reference)
  assert.equal(stored[0].receipt.status, 'valid')
  assert.ok(Number.isFinite(Date.parse(stored[0].receipt.validatedAt)))
  cachedHandoff = { token: 'already-saved-token', context: { pricingPreview: {
    pricing_token: entirePricingToken, pricing_snapshot_reference: quote.pricing_snapshot_reference, kwh: 100,
  } } }
  assert.deepEqual(await (await submit()).json(), { checkout_token: 'already-saved-token' })
  assert.equal(checks, 2)
  cachedHandoff = null
  opsValid = false
  assert.equal((await submit()).status, 409)
  assert.equal(stored.length, 1)
  opsValid = true
  assert.equal((await submit(entirePricingToken, validation)).status, 200)
  for (const handler of [route, validation]) {
    const longAddress = await submit(entirePricingToken, handler, 'a'.repeat(181))
    assert.equal(longAddress.status, 400)
    assert.equal((await longAddress.json()).error.field, 'address')
    const oversize = await submit('x'.repeat(24_001), handler)
    assert.equal(oversize.status, 400)
    assert.equal((await oversize.json()).error.code, 'pricing_token_too_long')
  }
  assert.equal(checks, 3)
  assert.equal(snapshotWrites, 0)

  area.expires_at = new Date(Date.now() - 60_000).toISOString()
  assert.equal((await submit()).status, 200)
  const { quoteContext } = stored[1].context
  assert.equal(quoteContext.resolution_token, 'synthetic-area')
  assert.equal(quoteContext.current_resolution_token, 'renewed-area')
  assert.equal(quoteContext.resolution_id, quote.resolution_id)
  const validate = currentResolutionToken => boundaries['@/lib/website/canonicalQuoteValidation'].validateCanonicalWebsiteQuote({
    resolutionToken: quoteContext.resolution_token,
    currentResolutionToken,
    pricingToken: entirePricingToken,
    contract: offer,
    requestedStartMode: 'earliest_possible',
    location: { postalCode: quoteContext.postal_code, city: quoteContext.city, address: quoteContext.address },
  }, { signal: new AbortController().signal, audit: 'checkout-context' })
  const final = await validate(quoteContext.current_resolution_token)
  assert.equal(final.ok, true)
  assert.equal(final.value.area.resolutionId, quote.resolution_id)
  assert.equal(final.value.area.gridAreaCode, 'renewed-grid')
  assert.equal(areaReads, 1)
  assert.equal(areaWrites, 1)
  renewedArea.price_area_code = 'SE4'
  assert.deepEqual(JSON.stringify(await validate(quoteContext.current_resolution_token)), JSON.stringify({ ok: false, reason: 'area_changed' }))
  assert.equal(areaReads, 1)

  renewedArea.price_area_code = 'SE3'
  const originalTerms = { binding_months: 0, auto_renew_enabled: false, renewal_term_months: null }
  offer.binding_period_months = 12
  offer.automatic_renewal = true
  offer.price_options = [{ price_option_reference: quote.price_option_reference, ...originalTerms }]
  const checksBeforeConflict = checks
  const conflict = await validate(quoteContext.current_resolution_token)
  assert.equal(conflict.reason, 'price_option_terms_unverified')
  assert.equal(checks, checksBeforeConflict)

  // A saved quote without a notice period cannot accept a notice period in days.
  const monthOffer = { ...offer }
  const dayOption = { price_option_reference: quote.price_option_reference, ...originalTerms, notice_days: 14, notice_months: 0 }
  Object.assign(offer, { binding_period_months: 0, automatic_renewal: false, notice_period_days: 14, price_options: [dayOption] })
  for (const terms of [undefined, originalTerms]) {
    quote.price_option_terms = terms
    assert.equal((await validate(quoteContext.current_resolution_token)).reason, 'quote_notice_missing')
  }
  const refused = await submit()
  assert.equal(refused.status, 409)
  assert.equal((await refused.json()).code, 'quote_notice_missing')
  assert.equal(checks, checksBeforeConflict)
  quote.price_option_terms = { ...originalTerms, notice_days: 14 }
  assert.equal((await validate(quoteContext.current_resolution_token)).ok, true)
  Object.assign(offer, { notice_period_days: undefined }, monthOffer)

  quote.price_option_terms = originalTerms
  const historic = await validate(quoteContext.current_resolution_token)
  assert.equal(historic.ok, true)
  assert.deepEqual(historic.value.quote.price_option_terms, originalTerms)
  opsValid = false
  assert.equal((await validate(quoteContext.current_resolution_token)).ok, false)
})

test('submission preparation and atomic lock use three storage operations and preserve scoped receipt recovery', async () => {
  let row = null
  const operations = []
  const table = {
    select: columns => query('read', null, columns),
    insert: async value => { operations.push(['insert']); row = { ...value }; return { error: null } },
    update: patch => query('update', patch),
  }
  function query(operation, patch, selectColumns) {
    const filters = []
    const api = {
      eq: (field, value) => { filters.push(record => record[field] === value); return api },
      is: (field, value) => {
        filters.push(record => (record[field] ?? null) === value)
        return api
      },
      neq: (field, value) => { filters.push(record => record[field] !== value); return api },
      select: columns => { selectColumns = columns; return api },
      async maybeSingle() {
        operations.push([operation, selectColumns, patch])
        if (!row || !filters.every(matches => matches(row))) return { data: null, error: null }
        if (patch) Object.assign(row, patch)
        const data = Object.fromEntries(selectColumns.split(',').map(key => [key, row[key]]))
        return { data, error: null }
      },
    }
    return api
  }
  const context = { apiBase: 'https://ops.example.invalid/api/v1', organization_reference: 'company-a', api_client_reference: 'client-a', channel: 'website', environment: 'test' }
  const store = harness('lib/website/submissionStore.ts', {
    '@/lib/ops/client/core': { getVerifiedOpsIntegrationContext: async () => context, opsBaseUrl: () => context.apiBase },
    '@/lib/ops/httpSafety': httpSafety,
    'node:crypto': nodeCrypto,
    '@supabase/supabase-js': { createClient: () => ({ from: () => table }) },
  }, { AbortSignal, process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic' } } }).exports
  const prepared = {
    userId: 'owner', submissionAttemptId: 'e11b7a30-8da8-4c6a-9f10-b49229be4941', idempotencyKey: 'website-application:e11b7a30-8da8-4c6a-9f10-b49229be4941',
    externalApplicationId: 'application_fixture', externalCustomerId: 'customer_fixture',
    offerReference: 'offer_fixture', payloadHash: 'prepared_fixture',
    requestContext: {}, pricingQuoteSnapshot: {}, contractDisplaySnapshot: {}, legalEvidenceSnapshot: {},
  }
  const exact = { submissionAttemptId: prepared.submissionAttemptId, opsPayloadHash: 'ops_fixture' }
  const first = await store.prepareWebsiteSubmission(prepared)
  await store.lockWebsiteSubmissionOpsPayload(exact)
  assert.deepEqual(operations.map(([operation]) => operation), ['read', 'insert', 'update'])
  assert.equal(operations[0][1].includes('snapshot'), false)
  assert.deepEqual({ ...row.request_context.receiptScope }, context)
  assert.equal(first.requestContext.receiptScope, undefined)
  assert.equal(row.status, 'submitting')
  assert.equal(row.ops_payload_hash, exact.opsPayloadHash)
  assert.equal(row.attempt_count, 1)

  row.status = 'failed'
  row.attempt_count = 2
  await store.lockWebsiteSubmissionOpsPayload(exact)
  assert.equal(row.attempt_count, 2)
  assert.equal(row.status, 'submitting')
  row.status = 'accepted'
  await store.lockWebsiteSubmissionOpsPayload(exact)
  assert.equal(row.status, 'accepted')
  assert.equal(row.attempt_count, 2)
  await assert.rejects(store.lockWebsiteSubmissionOpsPayload({ ...exact, opsPayloadHash: 'changed' }), /payload changed/)
  assert.equal(row.ops_payload_hash, exact.opsPayloadHash)
  assert.equal(row.status, 'accepted')
  const replay = await store.prepareWebsiteSubmission(prepared)
  assert.equal(replay.acceptedAt, first.acceptedAt)

  row.status = 'prepared'
  row.ops_payload_hash = null
  const [winner, conflict] = await Promise.allSettled([
    store.lockWebsiteSubmissionOpsPayload(exact),
    store.lockWebsiteSubmissionOpsPayload({ ...exact, opsPayloadHash: 'concurrent_change' }),
  ])
  assert.equal(winner.status, 'fulfilled')
  assert.equal(conflict.status, 'rejected')
  assert.match(conflict.reason.message, /payload changed/)
  assert.equal(row.ops_payload_hash, exact.opsPayloadHash)
  const now = new Date()
  const receipt = {
    submission_attempt_id: prepared.submissionAttemptId, user_id: prepared.userId,
    expires_at: new Date(+now + 86_400_000).toISOString(),
    public_result: { applicationNumber: 'TEST-000001', energyDirection: 'consumption', status: 'accepted',
      contractStatus: 'signed', workflowState: 'canonical_data_committed', customerNumber: '1',
      signedAt: now.toISOString(), signatureSnapshotSha256: 'd'.repeat(64) },
  }
  const calls = []
  let local = receipt
  const received = { status: 200, payload: { request_id: 'ops-request', data: {
    application_number: 'TEST-000001',
  } } }
  let response = received
  const receiptStore = harness('lib/website/applicationResultStore.ts', {
    './checkoutReceipt': harness('lib/website/checkoutReceipt.ts', {}).exports,
    '@/lib/ops/client/core': {
      recordValue: value => value && typeof value === 'object' && !Array.isArray(value) ? value : null,
      opsRequest: async (path, init) => {
        calls.push({ path, method: init.method, body: JSON.parse(init.body) })
        if (response instanceof Error) throw response
        return response
      },
    },
    '@/lib/ops/errors': { isOpsError: error => error instanceof Error && Number.isInteger(error.status) },
    'node:crypto': nodeCrypto, 'node:zlib': zlib,
    '@/lib/website/serverTokenSecret': { websiteServerSigningKeyring: () => null },
    './submissionStore': store,
    '@/lib/supabase/service': { scopedSupabaseService: () => ({ from: () => ({
      select() { return this }, eq() { return this }, maybeSingle: async () => ({ data: local, error: null }),
      upsert: async () => ({ error: null }),
    }) }) },
  }, { Buffer, AbortSignal, process: { env: { WEBSITE_RESULT_TOKEN_SECRET: 'synthetic-only-receipt-value-for-local-test' } } }).exports
  const recover = () => receiptStore.recoverWebsiteApplicationReceipt(prepared)
  // A retry can fail before OPS reaches the original request's idempotency record.
  // Run the real action catch block against the same submission store as the lookup.
  const source = ts.createSourceFile('page.tsx', fs.readFileSync(resolve(root, 'app/(public)/teckna-avtal/page.tsx'), 'utf8'), ts.ScriptTarget.Latest, true)
  const findFunction = (block, name) => block.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name)
  const action = findFunction(findFunction(source, 'TecknaPage').body, 'submitApplicationAction')
  const failure = action.body.statements.find(item => ts.isTryStatement(item) &&
    item.tryBlock.getText(source).includes('await submitApplicationToOps()')).catchClause
  const helpers = ['asRecord', 'stringFromRecord', 'opsErrorContext', 'opsErrorCode', 'opsFieldFailure']
    .map(name => findFunction(source, name).getText(source)).join('\n')
  const script = ts.transpileModule(helpers + '\nasync function reject(error, submissionLock) ' + failure.block.getText(source), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const reject = vm.runInNewContext(script + '\nreject', {
    isOpsError: error => Boolean(error.status), updateWebsiteSubmission: store.updateWebsiteSubmission,
    submissionAttemptId: prepared.submissionAttemptId, fail: (code, options) => ({ code, ...options }), console: { error() {} },
  })
  const retry = async error => reject(error, await store.lockWebsiteSubmissionOpsPayload(exact))
  row.status = 'prepared'
  row.ops_payload_hash = null
  local = null
  assert.equal((await retry({ status: 408 })).keepPendingAttempt, true)
  assert.equal(row.last_error_code, 'submission_outcome_unknown')
  const timeoutRow = { ...row }
  await retry({ status: 429 })
  assert.equal(row.status, 'submitting', 'rate limiting a retry cannot disprove the first submission')
  assert.equal(row.last_error_code, 'submission_outcome_unknown')
  const result = await receiptStore.recoverWebsiteApplicationReceipt({
    ...prepared, externalCustomerId: 'ignored', offerReference: 'ignored',
  })
  assert.deepEqual({ ...result }, { kind: 'received', applicationNumber: 'TEST-000001' })
  assert.deepEqual(calls, [{ path: '/api/v1/website/application-receipts/lookup', method: 'POST', body: {
    submission_attempt_id: prepared.submissionAttemptId, external_customer_id: 'customer_fixture', offer_reference: 'offer_fixture',
  } }])
  assert.equal(row.status, 'submitting')
  assert.equal(row.ops_application_number, undefined)
  for (const error of [
    new TypeError('network'), { status: 408 }, { status: 425 }, { status: 429 }, { status: 503 },
    { status: 409, details: { code: 'idempotency_in_progress' } },
    { status: 409, details: { code: 'application_business_in_progress' } },
    { status: 409, details: { code: 'idempotency_key_payload_mismatch' } }, { status: 422 },
  ]) {
    row = { ...timeoutRow }
    assert.equal((await retry(error)).keepPendingAttempt, true)
    assert.equal(row.status, 'submitting')
    assert.equal((await recover()).kind, 'received')
  }
  const terminal = await retry({ status: 409, details: { code: 'idempotent_failed' } })
  assert.equal(terminal.confirmedTerminalFailure, true)
  assert.equal(row.status, 'failed')
  assert.equal(row.last_error_code, 'idempotent_failed')
  assert.equal(await recover(), null)
  row = { ...timeoutRow, status: 'prepared', ops_payload_hash: null }
  await retry({ status: 422 })
  assert.equal(row.status, 'failed', 'initial validation rejection is definitive')
  row = { ...timeoutRow }
  for (response of [
    Object.assign(new Error('unknown'), { status: 404 }),
    { status: 201, payload: received.payload },
    { status: 200, payload: { data: received.payload.data } },
    { status: 200, payload: { ...received.payload, data: {} } },
    { status: 200, payload: { ...received.payload, data: { ...received.payload.data, application_number: 'bad number' } } },
  ]) assert.equal(await recover(), null)
  response = received
  row.ops_application_number = 'TEST-000002'
  assert.equal(await recover(), null, 'different application number')
  const lookupCount = calls.length
  row.status = 'failed'
  assert.equal(await recover(), null)
  local = receipt
  row.status = 'accepted'
  row.ops_application_number = 'TEST-000001'
  const { kind, token } = await recover()
  assert.equal(kind, 'receipt')
  const verified = await receiptStore.readWebsiteApplicationResultState(token)
  assert.equal(verified.status, 'verified')
  assert.equal(verified.expiresAt, receipt.expires_at)
  assert.equal(verified.result.applicationNumber, row.ops_application_number)
  for (const field of Object.keys(context)) {
    const original = context[field]
    context[field] = 'different'
    assert.equal(await recover(), null)
    await assert.rejects(store.prepareWebsiteSubmission(prepared))
    context[field] = original
  }
  row.ops_application_number = 'TEST-000002'
  assert.equal(await recover(), null)
  row.ops_application_number = 'TEST-000001'
  receipt.public_result = { ...receipt.public_result, checkout: { thank_you_ready: false, page_state: 'processing' }, status: 'processing' }
  row.status = 'submitting'
  assert.equal(await recover(), null, 'processing checkout must identify its application')
  receipt.public_result.checkout.application = { application_number: 'TEST-000002', status: 'processing' }
  assert.equal(await recover(), null, 'processing checkout must match the stored application')
  receipt.public_result.checkout.application.application_number = row.ops_application_number
  assert.equal((await receiptStore.readWebsiteApplicationResultState((await recover()).token)).result.status, 'processing')
  const expiry = receipt.expires_at
  receipt.expires_at = new Date(+now - 1000).toISOString()
  assert.equal(await recover(), null)
  receipt.expires_at = expiry
  local = null
  delete row.request_context.receiptScope
  assert.equal(await recover(), null, 'legacy rows cannot acquire a scope retrospectively')
  await assert.rejects(store.prepareWebsiteSubmission(prepared), /context could not be confirmed/)
  assert.equal(calls.length, lookupCount, 'stored or unbound receipts must not cause another lookup')
})

test('a queue deadline prevents retrying a transient failure after cancellation', async () => {
  const controller = new AbortController()
  let attempts = 0
  const result = httpSafety.retryIdempotentQueueQuery(async () => {
    attempts++
    return { status: 503, error: { message: 'gateway unavailable' } }
  }, controller.signal)
  await Promise.resolve()
  controller.abort(new Error('batch ended'))
  await assert.rejects(result, /batch ended/)
  assert.equal(attempts, 1)
})

test('onboarding cron reports each outcome after the independent queue branches settle', async () => {
  const pending = Promise.withResolvers()
  const calls = []
  const budgets = []
  const logged = []
  const route = harness('app/api/internal/customer-portal/onboarding/process/route.ts', {
    '@/lib/integrations/auth': cronAuth,
    '@/lib/ops/httpSafety': httpSafety,
    'next/server': { NextResponse },
    '@/lib/customerPortal/onboarding': {
      processPortalOnboardingJobs: async (_, signal) => {
        calls.push('onboarding')
        signal.throwIfAborted()
        return pending.promise
      },
    },
    '@/lib/customerPortal/authProfileSync': {
      processAuthProfileSyncJobs: async (_, signal) => {
        calls.push('profiles')
        signal.throwIfAborted()
        throw new Error('Synthetic profile queue failure')
      },
    },
    '@/lib/website/submissionStore': {
      processWebsiteSubmissionReconciliationJobs: async (_, signal) => {
        calls.push('submissions')
        assert.equal(signal.aborted, true)
        return new Promise(() => {})
      },
    },
    '@/lib/website/checkoutStatusReadback': {
      processWebsiteStatusWebhookJobs: async (_, signal) => {
        calls.push('applicationEvents')
        signal.throwIfAborted()
        return { processed: 1, completed: 1, failed: 0 }
      },
    },
  }, {
    process: { env: { CRON_SECRET: 'synthetic-cron-secret' } },
    AbortSignal: {
      timeout(milliseconds) {
        budgets.push(milliseconds)
        return budgets.length === 3 ? AbortSignal.abort(new DOMException('Expired', 'TimeoutError')) : new AbortController().signal
      },
    },
    console: { error(...entry) { logged.push(entry) } },
  }).exports
  const url = 'https://example.invalid/api/internal/customer-portal/onboarding/process'
  assert.equal((await route.GET(new Request(url))).status, 401)
  assert.deepEqual(calls, [])
  const result = route.GET(new Request(url, { headers: { authorization: 'Bearer synthetic-cron-secret' } }))
  const marker = Symbol('pending')
  try {
    assert.equal(await Promise.race([result, Promise.resolve(marker)]), marker)
    assert.deepEqual(calls, ['onboarding', 'profiles', 'submissions', 'applicationEvents'])
    assert.deepEqual(budgets, [45_000, 45_000, 45_000, 45_000])
  } finally {
    pending.resolve({ processed: 1, completed: 1, pending: 0, failed: 0 })
  }
  const response = await result
  assert.equal(response.status, 500)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(logged.map(([, detail]) => [detail.branch, detail.timedOut, detail.reason]), [
    ['profiles', false, 'Synthetic profile queue failure'],
    ['submissions', true, 'Expired'],
  ])
  assert.deepEqual(await response.json(), {
    ok: false,
    run_status: 'failed',
    failed_jobs: 0,
    onboarding: { processed: 1, completed: 1, pending: 0, failed: 0 },
    profiles: { error: 'branch_failed' },
    submissions: { error: 'branch_timeout' },
    applicationEvents: { processed: 1, completed: 1, failed: 0 },
  })
})

test('onboarding cron reports a partial run when a branch records failed jobs', async () => {
  const route = harness('app/api/internal/customer-portal/onboarding/process/route.ts', {
    '@/lib/integrations/auth': cronAuth,
    '@/lib/ops/httpSafety': httpSafety,
    'next/server': { NextResponse },
    '@/lib/customerPortal/onboarding': { processPortalOnboardingJobs: async () => ({ processed: 4, completed: 1, pending: 2, failed: 1 }) },
    '@/lib/customerPortal/authProfileSync': { processAuthProfileSyncJobs: async () => ({ processed: 2, completed: 0, failed: 2 }) },
    '@/lib/website/submissionStore': { processWebsiteSubmissionReconciliationJobs: async () => ({ processed: 1, completed: 1, failed: 0 }) },
    '@/lib/website/checkoutStatusReadback': { processWebsiteStatusWebhookJobs: async () => ({ processed: 0, completed: 0, failed: 0 }) },
  }, { process: { env: { CRON_SECRET: 'synthetic-cron-secret' } }, AbortSignal }).exports
  const response = await route.GET(new Request('https://example.invalid/cron', { headers: { authorization: 'Bearer synthetic-cron-secret' } }))
  assert.equal(response.status, 503)
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.equal(body.run_status, 'partial')
  assert.equal(body.failed_jobs, 3)
  assert.equal(body.onboarding.pending, 2)
  assert.equal(body.submissions.completed, 1)
})

test('a signed checkout webhook durably queues a readback and applies only the matching canonical signature', async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table ops_webhook_events (id text primary key, event_type text, organization_reference text, signature_valid boolean, payload jsonb, status text);
      create table website_application_submissions (submission_attempt_id uuid primary key, ops_application_number text, ops_application_reference text,
        ops_customer_number text, ops_status_source_updated_at timestamptz, ops_status_snapshot jsonb, status text, signed_at timestamptz,
        signature_snapshot_sha256 text, updated_at timestamptz);
    `)
    await db.exec(fs.readFileSync(resolve(root, 'supabase/migrations/20261209220000_web_checkout_status_readback.sql'), 'utf8'))
    const attempt = '11111111-1111-4111-8111-111111111111'
    await db.query("insert into website_application_submissions values ($1, 'APPLICATION-1', 'attempt_reference', 'CUSTOMER-1', null, null, 'submitting')", [attempt])
    const signedPayload = { aggregate: { type: 'website_customer_application', reference: 'attempt_reference' }, data: { application_number: 'APPLICATION-1', status: 'completed' } }
    const event = async (id, payload, signature = true) => db.query(`insert into ops_webhook_events (id, event_type, organization_reference, signature_valid, payload, status)
      values ($1, 'customer_application.status_changed', 'synthetic-org', $2, $3, 'processed')`, [id, signature, JSON.stringify(payload)])
    await event('webhook-id', signedPayload)
    await event('unsigned-id', signedPayload, false)
    await event('no-application-id', { ...signedPayload, data: { application_number: null, status: 'completed' } })
    const state = async (id = 'webhook-id') => (await db.query('select checkout_readback_state, checkout_readback_attempts, checkout_readback_result from ops_webhook_events where id = $1', [id])).rows[0]
    assert.equal((await state()).checkout_readback_state, 'pending')
    assert.equal((await state('unsigned-id')).checkout_readback_state, null)
    assert.equal((await state('no-application-id')).checkout_readback_state, 'manual_review')
    const identifiers = /^[a-z_]+$/
    class Query {
      filter = []
      constructor(table) { this.table = table }
      select(fields) { this.fields = fields; return this }
      update(patch) { this.patch = patch; return this }
      eq(field, value) { this.filter.push([field, '=', value]); return this }
      lte(field, value) { this.filter.push([field, '<=', value]); return this }
      in(field, values) { this.filter.push([field, 'in', values]); return this }
      order() { return this }
      limit(count) { this.count = count; return this }
      returns() { return this }
      maybeSingle() { this.single = true; return this }
      async run() {
        const parameters = []
        const bind = value => `$${parameters.push(value)}`
        const checked = field => { assert.match(field, identifiers); return field }
        const patch = this.patch && Object.entries(this.patch).map(([field, value]) => `${checked(field)}=${bind(value)}`).join(', ')
        const where = this.filter.map(([field, op, value]) => `${checked(field)} ${op} ${op === 'in' ? `(${value.map(bind).join(', ')})` : bind(value)}`).join(' and ')
        const rows = (await db.query(patch ? `update ${checked(this.table)} set ${patch} where ${where} returning ${this.fields}` :
          `select ${this.fields} from ${checked(this.table)} where ${where} limit ${this.count}`, parameters)).rows
        for (const row of rows) if (row.checkout_readback_at instanceof Date) row.checkout_readback_at = row.checkout_readback_at.toISOString()
        return { data: this.single ? rows[0] ?? null : rows, error: null }
      }
      then(resolve, reject) { return this.run().then(resolve, reject) }
    }
    // Use an exact millisecond lease in the test adapter, matching the JSON
    // string supplied by PostgREST to the real worker.
    await db.exec("update ops_webhook_events set checkout_readback_at = date_trunc('milliseconds', checkout_readback_at) where checkout_readback_at is not null")
    let ready = false, reads = 0
    let sourceTime = '2026-12-08T14:00:00Z'
    let sha = 'e'.repeat(64)
    const worker = harness('lib/website/checkoutStatusReadback.ts', {
      '@/lib/supabase/service': { scopedSupabaseService: () => ({ from: name => new Query(name), rpc: async (name, args) => {
        assert.equal(name, 'gridex_confirm_checkout_status_readback')
        const result = await db.query('select gridex_confirm_checkout_status_readback($1,$2,$3) as confirmed', [args.p_attempt, args.p_application_number, args.p_source_time])
        return { data: result.rows[0].confirmed, error: null }
      } }) },
      '@/lib/ops/client': {
        getVerifiedOpsIntegrationContext: async () => ({ organization_reference: 'synthetic-org' }),
        fetchOpsWebsiteApplicationStatus: async (number, options) => {
          assert.equal(number, 'APPLICATION-1')
          assert.equal(options.includeWebhookDiagnostics, false)
          options.signal.throwIfAborted()
          reads++
          if (!ready) throw Error('Synthetic transport interruption')
          return { application_number: number, status: 'accepted', stage: 'canonical_data_committed', contract_status: 'signed',
            customer_number: 'CUSTOMER-1', updated_at: sourceTime, supplier_switch_status: 'not_created', raw: {
              application_number: number, status: 'accepted', stage: 'canonical_data_committed', contract_status: 'signed', customer_number: 'CUSTOMER-1',
              checkout: { thank_you_ready: true, page_state: 'success' }, signed_at: sourceTime, signature_snapshot_sha256: sha,
            } }
        },
      },
      './submissionStore': { syncWebsiteSubmissionStatus: async data => {
        assert.equal(data.opsApplicationNumber, 'APPLICATION-1')
        return (await db.query(`update website_application_submissions set ops_status_snapshot=$1, ops_status_source_updated_at=$2
          where submission_attempt_id=$3 and (ops_status_source_updated_at is null or ops_status_source_updated_at < $2)`,
        [JSON.stringify(data.snapshot), data.sourceUpdatedAt, attempt])).affectedRows === 1
      } },
    }, { AbortSignal }).exports
    assert.equal((await worker.processWebsiteStatusWebhookJobs()).failed, 1)
    assert.equal((await state()).checkout_readback_state, 'retry')
    await db.exec("update ops_webhook_events set checkout_readback_at = date_trunc('milliseconds', now() - interval '1 minute') where id='webhook-id'")
    ready = true
    const outcomes = await Promise.all([worker.processWebsiteStatusWebhookJobs(), worker.processWebsiteStatusWebhookJobs()])
    assert.equal(outcomes.reduce((total, result) => total + result.completed, 0), 1)
    assert.equal(reads, 2)
    assert.deepEqual(await state(), { checkout_readback_attempts: 2, checkout_readback_state: 'status_applied', checkout_readback_result: 'signature_confirmed' })
    assert.deepEqual((await db.query('select status, signature_snapshot_sha256 from website_application_submissions')).rows[0], { status: 'accepted', signature_snapshot_sha256: sha })
    await db.exec("update ops_webhook_events set status='processed' where id='webhook-id'")
    assert.equal((await state()).checkout_readback_state, 'status_applied')
    assert.equal((await db.query('select gridex_confirm_checkout_status_readback($1,$2,$3) as confirmed', [attempt, 'OTHER-APPLICATION', sourceTime])).rows[0].confirmed, false)

    const requeue = attempts => db.query(`update ops_webhook_events set checkout_readback_state='retry',
      checkout_readback_attempts=$1, checkout_readback_at=date_trunc('milliseconds', now()-interval '1 minute') where id='webhook-id'`, [attempts])
    await requeue(0)
    assert.equal((await worker.processWebsiteStatusWebhookJobs()).completed, 1)
    assert.equal((await state()).checkout_readback_state, 'superseded')
    await db.exec("update website_application_submissions set status='submitting', ops_status_snapshot=null, ops_status_source_updated_at=null, signature_snapshot_sha256=null, signed_at=null")
    sha = null
    await requeue(0)
    assert.equal((await worker.processWebsiteStatusWebhookJobs()).failed, 1)
    assert.deepEqual(await state(), { checkout_readback_attempts: 1, checkout_readback_state: 'retry', checkout_readback_result: 'signature_pending' })
    await requeue(7)
    assert.equal((await worker.processWebsiteStatusWebhookJobs()).failed, 1)
    assert.equal((await state()).checkout_readback_state, 'manual_review')
    assert.equal((await db.query('select status from website_application_submissions')).rows[0].status, 'submitting')
    sourceTime = '2026-12-08T14:05:00Z'
    sha = 'a'.repeat(64)
    await requeue(0)
    assert.equal((await worker.processWebsiteStatusWebhookJobs()).completed, 1)
    assert.equal((await state()).checkout_readback_result, 'signature_confirmed')
  } finally { await db.close() }
})

test('admin health keeps release verification and last successful per-flow observations separate through recovery', async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite()
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(fs.readFileSync(resolve(root, 'supabase/migrations/20261209221000_web_ops_health_observations.sql'), 'utf8'))
    const manifest = JSON.parse(fs.readFileSync(resolve(root, 'docs/openapi/release-manifest.json'), 'utf8'))
    const release = JSON.parse(fs.readFileSync(resolve(root, 'docs/openapi/verification-status.json'), 'utf8'))
    let readinessOk = false, readsAvailable = true, isAdmin = true, checkedAt = '2026-12-08T12:00:00Z'
    let observedKey, cachedAt, upstreamFailed = false
    const context = () => ({ organization_reference: 'synthetic-org', api_client_reference: 'synthetic-client',
      contract_version: 'synthetic-runtime-version', raw: {}, capabilities: { website_checkout_ready: readinessOk } })
    const createHandler = () => harness('app/api/internal/integrations/gridex/health/route.ts', {
      'next/server': { NextResponse }, 'node:crypto': nodeCrypto,
      '@/lib/admin/getAdminContext': { getAdminContext: async () => ({ userId: 'fixture-id', permissions: [], isAdmin }) },
      '@/lib/ops/client': {
        getVerifiedOpsIntegrationObservation: async forceFresh => {
          if (upstreamFailed) throw Error('Upstream unavailable')
          if (cachedAt && !forceFresh) return { value: context(), source: 'cache', observedAt: cachedAt }
          return { value: context(), source: 'live', observedAt: checkedAt }
        },
        isOpsError: () => false,
        fetchOpsPublicContractDiagnostics: async () => { if (!readinessOk) throw Error('Private upstream detail'); return { items: [] } },
      },
      '@/lib/ops/contract': { GRIDEX_WEBSITE_API_CONTRACT_VERSION: 'synthetic-runtime-version' },
      '@/lib/ops/config': { getGridexConfigurationStatus: () => ({}), getGridexDeploymentMetadata: () => ({ deploymentId: 'fixture-release' }) },
      '@/lib/website/publicContractFeed': { loadWebsitePublicContractFeed: async () => ({ contracts: [{ price_options: [{}] }], blockedContracts: [],
        snapshot: { contracts: [{}], blocked_contracts: [], stale: false } }) },
      '@/lib/website/publicContractSnapshotStore': { inspectWebsitePublicContractSnapshotStore: async () => ({ available: true }) },
      '@/lib/supabase/service': { scopedSupabaseService: () => ({ rpc: (name, args) => ({ returns: async () => {
        assert.equal(name, 'gridex_record_ops_health_observations')
        if (!readsAvailable) throw Error('private database failure')
        observedKey = args.p_deployment_key
        const { rows } = await db.query('select * from gridex_record_ops_health_observations($1,$2,$3)',
          [args.p_deployment_key, args.p_observed_at, JSON.stringify(args.p_flows)])
        return { data: rows }
      } }) }) },
      '@/docs/openapi/release-manifest.json': { default: manifest },
      '@/docs/openapi/verification-status.json': { default: release },
    }, { URL, AbortSignal, process: { env: { VERCEL_ENV: 'preview' } }, Date: class extends Date { constructor() { super(checkedAt) } } }).exports.GET
    const req = new Request('https://example.invalid/health?force_refresh=true')
    const first = await (await createHandler()(req)).json()
    assert.equal(first.ok, false)
    assert.equal(first.last.successful_call_at, null)
    assert.equal(Date.parse(first.last.failed_call_at), Date.parse(checkedAt))
    assert.equal(first.website_contract.checksum_matches, null)
    assert.equal(first.website_contract.verified_at_release, release.verified_at)
    assert.equal(first.history.flows.find(flow => flow.flow === 'catalogue').ready, true)
    assert.equal(first.history.flows.find(flow => flow.flow === 'diagnostics').ready, false)
    assert.doesNotMatch(JSON.stringify(first), /Private upstream detail/)
    readinessOk = true
    checkedAt = '2026-12-08T12:05:00Z'
    const recovered = await (await createHandler()(req)).json()
    assert.equal(recovered.ok, true)
    assert.equal(Date.parse(recovered.last.successful_call_at), Date.parse(checkedAt))
    assert.equal(recovered.last.failed_call_at, first.last.failed_call_at)
    assert.equal(recovered.api_contract.observation_source, 'live')
    assert.equal(recovered.api_contract.observed_at, checkedAt)
    cachedAt = checkedAt
    checkedAt = '2026-12-08T12:05:20Z'
    const cached = await (await createHandler()(new Request('https://example.invalid/health'))).json()
    assert.equal(cached.api_contract.observation_source, 'cache')
    assert.equal(cached.api_contract.observed_at, cachedAt)
    assert.equal(cached.api_contract.live_version, 'synthetic-runtime-version')
    assert.equal(Date.parse(cached.checked_at), Date.parse(checkedAt))
    assert.equal(cached.last.successful_call_at, recovered.last.successful_call_at)
    for (const flow of ['integration', 'overall', 'checkout']) {
      assert.equal(Date.parse(cached.history.flows.find(row => row.flow === flow).observed_at), Date.parse(cachedAt))
    }
    const stale = await db.query('select * from gridex_record_ops_health_observations($1,$2,$3) where flow = $4',
      [observedKey, '2026-12-08T12:02:00Z', JSON.stringify({ overall: false }), 'overall'])
    assert.equal(stale.rows[0].ready, true)
    upstreamFailed = true
    const failed = await (await createHandler()(req)).json()
    assert.equal(failed.api_contract.observation_source, 'unknown')
    assert.equal(failed.api_contract.observed_at, null)
    assert.equal(failed.api_contract.live_version, null)
    assert.equal(failed.last.successful_call_at, recovered.last.successful_call_at)
    upstreamFailed = false
    readsAvailable = false
    assert.equal((await (await createHandler()(req)).json()).history.available, false)
    isAdmin = false
    assert.equal((await createHandler()(req)).status, 403)
  } finally { await db.close() }
})

test('rate-limit cleanup is an independent protected cron with its own result', async () => {
  const cutoff = new Date('2026-11-15T12:00:00Z').toISOString()
  const filters = []
  let error = null
  const routePath = '/api/internal/rate-limits/cleanup'
  const route = harness(`app${routePath}/route.ts`, {
    '@/lib/integrations/auth': cronAuth,
    '@/lib/api/webBoundary': webBoundary,
    '@/lib/supabase/service': { supabaseService: {
      from(table) {
        assert.equal(table, 'distributed_rate_limits')
        return { delete: options => {
          assert.equal(options.count, 'exact')
          return { lt: (column, value) => {
            filters.push([column, value])
            return { abortSignal: async signal => {
              assert.ok(signal instanceof AbortSignal)
              return { count: error ? null : 2, error }
            } }
          } }
        } }
      },
    } },
  }, {
    Date: class extends Date { static now() { return Date.parse('2026-11-22T12:00:00Z') } },
    AbortSignal, console: { info() {}, error() {} },
  }).exports
  const url = `https://example.invalid${routePath}`
  assert.equal((await route.GET(new Request(url))).status, 401)
  assert.deepEqual(filters, [])
  const authorized = () => new Request(url, { headers: { authorization: 'Bearer synthetic-cron-secret' } })
  const success = await route.GET(authorized())
  assert.equal(success.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(await success.json(), { ok: true, deleted: 2 })
  assert.deepEqual(filters, [['reset_at', cutoff]])
  error = { message: 'Synthetic database error' }
  assert.equal((await route.GET(authorized())).status, 503)
  const config = JSON.parse(fs.readFileSync(resolve(root, 'vercel.json'), 'utf8'))
  assert.equal(config.crons.find(job => job.path === routePath).schedule, '50 * * * *')
})

test('support receipt cron preserves four-item claims and reports oldest waiting age independently', async () => {
  const now = Date.parse('2026-11-22T12:00:00Z')
  const operations = Array.from({ length: 5 }, (_, index) => ({
    operation_id: `receipt_${index}`, recipient: 'synthetic@example.invalid', body: 'Synthetic receipt',
    claim_token: `claim_${index}`, attempt_count: 1, status: 'pending', first_attempt_at: new Date(now).toISOString(),
    created_at: new Date(now - 600_000 + index * 1000).toISOString(),
  }))
  const sends = []
  let ageError = false, ageReads = 0
  let alertFailure = false
  let writeFailure
  const providerErrors = new Map()
  const db = {
    rpc: (name, params) => {
      assert.equal(name, 'gridex_claim_public_receipts_v1')
      assert.equal(params.p_limit, 4)
      const batch = operations.filter(row => row.status === 'pending').slice(0, params.p_limit)
      for (const row of batch) row.status = 'processing'
      return { abortSignal(signal) {
        assert.ok(signal instanceof AbortSignal)
        return { data: batch, error: null }
      } }
    },
    from(name) {
      assert.equal(name, 'public_support_receipts')
      return {
        update(patch) {
          const filters = {}
          const query = {
            eq(key, value) { filters[key] = value; return this },
            select() { return this },
            abortSignal(signal) { assert.ok(signal instanceof AbortSignal); return this },
            async maybeSingle() {
              const row = operations.find(candidate => Object.entries(filters).every(([key, value]) => candidate[key] === value))
              assert.ok(row, 'the original claim token must still own the receipt')
              assert.equal(filters.status, 'processing')
              assert.ok(filters.claim_token)
              if (row.operation_id === writeFailure) return { data: null, error: { message: 'Synthetic isolated write failure' } }
              Object.assign(row, patch)
              return { data: { operation_id: row.operation_id }, error: null }
            },
          }
          return query
        },
        select(column) {
          assert.equal(column, 'created_at')
          return {
            in(field, statuses) { assert.equal(field, 'status'); assert.deepEqual([...statuses], ['pending', 'failed']); return this },
            order(field) { assert.equal(field, 'created_at'); return this },
            limit(value) { assert.equal(value, 1); return this },
            abortSignal(signal) { assert.ok(signal instanceof AbortSignal); return this },
            async maybeSingle() {
              if (++ageReads === 1) return { data: null, status: 502, error: { message: 'gateway' } }
              return ageError
                ? { data: null, error: { message: 'Synthetic metric failure' } }
                : { data: operations.find(row => row.status === 'pending') ?? null, error: null }
            },
          }
        },
      }
    },
  }
  const receipts = harness('lib/customerPortal/publicSupportReceipts.ts', { '@/lib/supabase/service': { supabaseService: db }, '@/lib/ops/httpSafety': httpSafety }, {
    process: { env: { GRIDEX_SUPPORT_RECEIPT_RESEND_KEY: 'synthetic-key', GRIDEX_SUPPORT_RECEIPT_FROM: 'synthetic@example.invalid' } },
    Date: class extends Date { static now() { return now } },
    AbortSignal,
    console: { error() {} },
    fetch: async (_url, init) => {
      sends.push(init.headers['Idempotency-Key'])
      const name = providerErrors.get(init.headers['Idempotency-Key'])
      return name ? Response.json({ name }, { status: 409 }) : Response.json({ id: 'synthetic-provider-id' })
    },
  }).exports
  const routePath = '/api/internal/support/receipts/process'
  const route = harness(`app${routePath}/route.ts`, {
    '@/lib/api/webBoundary': webBoundary,
    '@/lib/integrations/auth': cronAuth,
    '@/lib/ops/httpSafety': httpSafety,
    '@/lib/customerPortal/publicSupportReceipts': receipts,
    '@/lib/support/staffAlert': { sendStaffInquiryAlert: async () => {
      if (alertFailure) throw new Error('Synthetic alert failure')
      return { alerted: 0 }
    } },
  }, { AbortSignal, console: { error() {}, info() {} } }).exports
  const request = () => new Request(`https://example.invalid${routePath}`, { headers: { authorization: 'Bearer synthetic-cron-secret' } })
  const first = await route.GET(request())
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), { ok: true, processed: 4, sent: 4, failed: 0, oldestWaitingAgeMs: 596_000, staffAlerted: 0 })
  assert.equal(ageReads, 2)
  ageError = true
  const second = await route.GET(request())
  assert.equal(second.status, 200)
  assert.deepEqual(await second.json(), { ok: true, processed: 1, sent: 1, failed: 0, oldestWaitingAgeMs: null, staffAlerted: 0 })
  assert.equal(ageReads, 3)
  assert.deepEqual(sends, operations.map(row => `public-support-receipt:${row.operation_id}`))
  for (const row of operations.slice(0, 4)) {
    row.status = 'pending'
    row.claim_token = `new-${row.operation_id}`
  }
  writeFailure = operations[0].operation_id
  providerErrors.set('public-support-receipt:receipt_2', 'concurrent_idempotent_requests')
  providerErrors.set('public-support-receipt:receipt_3', 'invalid_idempotent_request')
  assert.equal((await route.GET(request())).status, 503)
  assert.equal(operations[0].status, 'processing')
  assert.equal(operations[1].status, 'sent')
  assert.equal(operations[2].status, 'failed')
  assert.equal(operations[2].last_error_code, 'concurrent_idempotent_requests')
  assert.ok(Date.parse(operations[2].next_attempt_at) > now)
  assert.equal(operations[3].status, 'manual_review')
  assert.deepEqual(sends.slice(5), operations.slice(0, 4).map(row => `public-support-receipt:${row.operation_id}`))

  // Model a reclaimed lock and a retry becoming due in the next batch.
  for (const index of [0, 2]) {
    operations[index].status = 'pending'
    operations[index].claim_token = `retry-${index}`
  }
  writeFailure = undefined
  providerErrors.clear()
  assert.equal((await route.GET(request())).status, 200)
  assert.deepEqual(sends.slice(-2), ['public-support-receipt:receipt_0', 'public-support-receipt:receipt_2'])
  assert.equal(operations[0].status, 'sent')
  assert.equal(operations[2].status, 'sent')
  assert.equal(operations[3].status, 'manual_review')

  operations[1].status = 'pending'
  operations[1].claim_token = 'beside-alert'
  alertFailure = true
  assert.equal((await route.GET(request())).status, 503, 'a missing staff alert is visible as a failed run')
  assert.equal(operations[1].status, 'sent', 'a failed staff alert does not stop the customer receipts')
  const config = JSON.parse(fs.readFileSync(resolve(root, 'vercel.json'), 'utf8'))
  assert.equal(config.crons.find(job => job.path === routePath).schedule, '*/2 * * * *')
})

test('support receipt cron returns before its host deadline and a late claim cannot send mail', async () => {
  const deadlines = new Map()
  const stalled = Promise.withResolvers()
  let sends = 0
  const db = { rpc: () => ({ abortSignal: () => stalled.promise }) }
  const receipts = harness('lib/customerPortal/publicSupportReceipts.ts', { '@/lib/supabase/service': { supabaseService: db }, '@/lib/ops/httpSafety': httpSafety }, {
    process: { env: { GRIDEX_SUPPORT_RECEIPT_RESEND_KEY: 'synthetic-key', GRIDEX_SUPPORT_RECEIPT_FROM: 'synthetic@example.invalid' } },
    AbortSignal, fetch: async () => { sends++; return Response.json({ id: 'late' }) },
  }).exports
  const route = harness('app/api/internal/support/receipts/process/route.ts', {
    '@/lib/api/webBoundary': webBoundary,
    '@/lib/integrations/auth': cronAuth,
    '@/lib/ops/httpSafety': httpSafety,
    '@/lib/customerPortal/publicSupportReceipts': receipts,
    '@/lib/support/staffAlert': { sendStaffInquiryAlert: () => new Promise(() => {}) },
  }, {
    AbortSignal: { timeout(ms) {
      const controller = new AbortController()
      deadlines.set(ms,controller)
      return controller.signal
    } },
    console: { error() {} },
  }).exports
  const pending = route.GET(new Request('https://example.invalid/', { headers: { authorization: 'Bearer synthetic-cron-secret' } }))
  const [send, batch] = [...deadlines.keys()].sort((a,b) => a-b)
  assert.ok(send < batch && batch + 3_000 < route.maxDuration * 1000)
  deadlines.get(send).abort()
  deadlines.get(batch).abort()
  assert.equal((await pending).status,503)
  stalled.resolve({ data: [{ operation_id:'late', first_attempt_at:new Date().toISOString(), attempt_count:1 }] })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(sends,0)
})

test('password recovery carries the safe invoice destination from login through password update', async () => {
 const origin = 'https://gridex.example.test';
 const login = harness('app/login/page.tsx', {...recoveryBoundaries, './actions': {loginWithPassword(){}}});
 const verify = harness('app/auth/confirm/route.ts', {
  ...recoveryBoundaries, 'next/server': {NextResponse},
  '@/lib/supabase/server': {createSupabaseServerActionClient: async () => ({auth:{verifyOtp: async () => ({data:{session:{user:{id:'customer'}}},error:null})}})},
  '@/lib/customerPortal/authProfileSync': {}, '@/lib/customerPortal/onboardingResume': {},
 }, {URL});
 for (const [input, expected] of [['/dashboard/invoices?year=2026#latest','/dashboard/invoices?year=2026#latest'], ['//external.example','/mina-sidor']]) {
  const initial = await login.render({searchParams:Promise.resolve({next:input})});
  const forgotHref = nodes(initial).find(node => node.props?.href?.startsWith('/login/forgot-password?')).props.href;
  let redirectTo;
  const forgot = harness('app/login/forgot-password/page.tsx', {
   ...recoveryBoundaries,
   '@/lib/supabase/client': {createSupabaseBrowserClient: () => ({auth:{resetPasswordForEmail:async (_email, options) => {
    redirectTo=options.redirectTo;
    return {error:null};
   }}})},
  }, {URLSearchParams, window:{location:new URL(forgotHref, origin)}});
  forgot.render();
  forgot.effects[0]();
  forgot.states[0]='customer@example.test';
  await nodes(forgot.render()).find(node=>node.type==='form').props.onSubmit(event);
  const callback=new URL(redirectTo);
  callback.searchParams.set('token_hash','synthetic');
  callback.searchParams.set('type','recovery');
  const verified=await verify.exports.GET(new Request(callback));
  const resetUrl=new URL(verified.headers.get('location'));
  assert.equal(resetUrl.pathname,'/login/reset-password');
  assert.equal(resetUrl.searchParams.get('next'),expected);

  let destination;
  const reset=harness('app/login/reset-password/page.tsx', {
   ...recoveryBoundaries, '@/lib/auth/passwordPolicy':policy,
   'next/navigation':{useRouter:()=>({push:value=>{destination=value}})},
   '@/lib/supabase/client':{createSupabaseBrowserClient:()=>({auth:{
    getSession:async()=>({data:{session:{user:{id:'customer'}}},error:null}),
    onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
    updateUser:async()=>({error:null}),
   }})},
  }, {URLSearchParams, window:{location:resetUrl,setTimeout:fn=>fn()}});
  reset.render();
  reset.effects[0]();
  await Promise.resolve();
  reset.states[1]=reset.states[2]='Synthetic-Password1';
  await nodes(reset.render()).find(node=>node.type==='form').props.onSubmit(event);
  const nextLogin=new URL(destination,origin);
  assert.equal(nextLogin.pathname,'/login');
  assert.equal(nextLogin.searchParams.get('status'),'password-updated');
  const form=await login.render({searchParams:Promise.resolve(Object.fromEntries(nextLogin.searchParams))});
  assert.equal(nodes(form).find(node=>node.props?.name==='next').props.value,expected);
 }
})

test('login preserves invoice and document targets across temporary session verification failures', async () => {
 const destinations = ['/dashboard/invoices?year=2026', '/dashboard/documents#signed'];
 let verified = false;
 let signOuts = 0;
 const calls = [];
 const user = {id:'synthetic-user',email:'person@example.test'};
 const supabase = {
  auth:{
   signInWithPassword:async()=>({error:null}),
   getUser:async()=>verified ? {data:{user},error:null} : {data:{user:null},error:{status:503}},
   signOut:async()=>{signOuts++;return {error:null};},
  },
  rpc:async name=>{calls.push(name);return {data:[],error:null};},
  from:()=>({select(){return this;},eq(){return this;},returns:async()=>({data:[],error:null})}),
 };
 const login = harness('app/login/actions.ts', {
  ...recoveryBoundaries,
  'next/navigation':{redirect:path=>{throw Object.assign(new Error(path),{path});}},
  '@/lib/supabase/server':{createSupabaseServerActionClient:async()=>supabase},
  '@/lib/customerPortal/onboardingResume':{resumePortalOnboardingForConfirmedUserSafely:async input=>{
   assert.equal(input.userId,user.id);
   calls.push('onboarding');
   return {blocked:0};
  }},
 });
 for (const next of destinations) {
  const form = new FormData();
  form.set('email',user.email);
  form.set('password','synthetic-password');
  form.set('next',next);
  verified=false;
  calls.length=0;
  await assert.rejects(login.exports.loginWithPassword(form), error=>{
   const target=new URL(error.path,'https://gridex.example.test');
   assert.equal(target.pathname,'/login');
   assert.equal(target.searchParams.get('next'),next);
   assert.match(target.searchParams.get('error'),/verifiera sessionen.*försök/i);
   return true;
  });
  assert.deepEqual(calls,[]);
  verified=true;
  await assert.rejects(login.exports.loginWithPassword(form), {path:next});
  assert.ok(calls.includes('onboarding'));
 }
 assert.equal(signOuts,2);
});

test('login distinguishes temporary Auth errors and keeps the same message for invalid credentials', async () => {
 let authError;
 const login=harness('app/login/actions.ts', {
  ...recoveryBoundaries,
  'next/navigation':{redirect:path=>{throw Object.assign(new Error(path),{path});}},
  '@/lib/supabase/server':{createSupabaseServerActionClient:async()=>({auth:{
   signInWithPassword:async()=>({error:authError}),
   getUser:async()=>{throw Error('No user verification after a rejected password');},
  }})},
  '@/lib/customerPortal/onboardingResume':{},
 });
 for (const [status,code,temporary] of [[503,'unexpected_failure',true],[429,'over_request_rate_limit',true],[0,'network',true],[400,'invalid_credentials',false],[404,'user_not_found',false]]) {
  authError={status,code};
  const form=new FormData();
  form.set('email','person@example.test');
  form.set('password','synthetic-password');
  form.set('next','/dashboard/invoices');
  await assert.rejects(login.exports.loginWithPassword(form), error=>{
   const target=new URL(error.path,'https://gridex.example.test');
   assert.equal(target.searchParams.get('next'),'/dashboard/invoices');
   assert.equal(target.searchParams.get('error'),temporary
    ? 'Inloggningen är tillfälligt otillgänglig. Försök igen om en stund.'
    : 'Fel e-post eller lösenord');
   return true;
  });
 }
});

test('login checks privileges only for admin destinations and starts portal work before audit finishes', async () => {
 const operations = [];
 let admin = false;
 let releaseAudit;
 const observeErrors = [];
 const user = {id:'verified-user',email:'person@example.test'};
 const supabase = {
  auth: {
   signInWithPassword:async()=>({error:null}),
   getUser:async()=>({data:{user},error:null}),
   signOut:async()=>({error:null}),
  },
  rpc:async name=>{
   operations.push(name);
   if (name==='gridex_my_permissions_v1') return {data:admin ? ['admin.access'] : [],error:null};
   if (releaseAudit) await releaseAudit;
   return {error:Error('synthetic audit outage')};
  },
  from:table=>{
   operations.push(table);
   return {select(){return this;},eq(_key,id){assert.equal(id,user.id);return this;},returns:async()=>({data:[],error:null})};
  },
 };
 let resumed;
 const portalStarted = new Promise(resolve => {resumed=resolve;});
 const login=harness('app/login/actions.ts', {
  ...recoveryBoundaries,
  'next/navigation':{redirect:path=>{throw Object.assign(new Error(path),{path});}},
  '@/lib/supabase/server':{createSupabaseServerActionClient:async()=>supabase},
  '@/lib/customerPortal/onboardingResume':{resumePortalOnboardingForConfirmedUserSafely:async ({userId})=>{
   assert.equal(userId,user.id);
   operations.push('portal');
   resumed();
   return {blocked:0};
  }},
 }, {console:{error:(...args)=>observeErrors.push(args)}});
 const submit=next=>{
  const form=new FormData();
  form.set('email',user.email);
  form.set('password','synthetic-password');
  form.set('next',next);
  return login.exports.loginWithPassword(form);
 };
 let unblock;
 releaseAudit=new Promise(resolve=>{unblock=resolve;});
 const customer=submit('/mina-sidor');
 await portalStarted;
 assert.deepEqual(operations,['gridex_my_log_login_v1','portal']);
 assert.equal(observeErrors.length,0);
 unblock();
 await assert.rejects(customer,{path:'/mina-sidor'});
 assert.equal(observeErrors.length,1);
 releaseAudit=null;
 admin=true;
 for (const [target,expected] of [['/dashboard','/admin'], ['/admin/agreements','/admin/agreements'], ['/dashboard/invoices','/dashboard/invoices']]) {
  operations.length=0;
  await assert.rejects(submit(target),{path:expected});
  const adminChecks=target!=='/dashboard/invoices';
  assert.equal(operations.includes('gridex_my_permissions_v1'),adminChecks);
  assert.equal(operations.includes('user_roles'),adminChecks);
 }
 admin=false;
 await assert.rejects(submit('/admin/agreements'),{path:'/login?reason=forbidden'});
});

test('PROD-73 receipt check distinguishes received applications from locally signed results', async () => {
  const file = 'app/(public)/teckna-avtal/page.tsx'
  const source = ts.createSourceFile(file, fs.readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest, true)
  const page = source.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === 'TecknaPage')
  const action = page.body.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === 'recoverApplicationReceipt')
  const code = ts.transpileModule(action.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  let response = { kind: 'received', applicationNumber: 'TEST-000001' }
  const check = vm.runInNewContext(code + '\nrecoverApplicationReceipt', {
    getCurrentPortalAuth: async () => ({ id: 'verified-fixture' }),
    checkRateLimit: async () => ({ allowed: true }),
    normalizeText: value => value,
    recoverWebsiteApplicationReceipt: async input => {
      assert.deepEqual({ ...input }, { userId: 'verified-fixture', submissionAttemptId: 'attempt' })
      return response
    },
    redirect: target => ({ target }),
  })
  const data = new FormData()
  data.set('submission_attempt_id', 'attempt')
  data.set('external_customer_id', 'ignored')
  assert.deepEqual({ ...await check({}, data) }, { message: 'Vi har tagit emot din ansökan med nummer TEST-000001.' })
  response = null
  assert.match((await check({}, data)).message, /inte hitta ett kvitto/)
  response = { kind: 'receipt', token: 'fixture' }
  assert.equal((await check({}, data)).target, '/teckna-avtal/tack?result=fixture')
})
