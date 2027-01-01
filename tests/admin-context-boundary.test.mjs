import {canOperate} from '../lib/admin/operationsAccess.ts'
import {requireOperationsPage} from '../lib/admin/operationsPage.ts'
import {GET as auditExport} from '../app/admin/audit/pricing/export/route.ts'
import {assignSupportTicketAction,updateSupportTicketStatusAction,saveLocalSupportNote} from '../app/admin/support-tickets/actions.ts'
import assert from 'node:assert/strict'
import {beforeEach,test} from 'node:test'
import {getAdminContext} from '../lib/admin/getAdminContext.ts'
import {requireAdminPageAccess,requireAdminActionAccess} from '../lib/admin/guards.ts'
import {hasPermission} from '../lib/admin/permissions.ts'
import {POST as replay} from '../app/api/admin/customer-portal/outbox/route.ts'
import {POST as cis} from '../app/api/admin/cis/actions/route.ts'
import {OpsError} from '../lib/ops/errors.ts'

const user={id:'11111111-1111-4111-8111-111111111111',email:'staff@example.invalid'}
let permissions,roles,signedIn,readError
beforeEach(()=>{
 permissions=['support_tickets.manage'];roles=[{role:'staff',is_active:true}];signedIn=true;readError=null
 globalThis.__adminBoundary={privilegedWrites:0,client:{auth:{getUser:async()=>({data:{user:signedIn?user:null}})},
  rpc:async()=>({data:permissions,error:readError}),from:()=>({select(){return this},eq(){return this},returns:async()=>({data:roles,error:readError})})}}
})
const request=body=>new Request('https://gridex.se/api/admin/customer-portal/outbox',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
test('ticket manager retains its console page but cannot replay customer operations or manage CIS',async()=>{
 const ctx=await getAdminContext()
 assert.equal(ctx.isAdmin,false,'a scoped support permission must never become full administration')
 assert.equal((await requireAdminPageAccess({anyOf:['support_tickets.manage']})).userId,user.id)
 assert.equal(hasPermission(ctx,'integrations.write'),false)
 assert.equal(hasPermission(ctx,'support_tickets.manage'),true)
 assert.equal((await replay(request({id:'22222222-2222-4222-8222-222222222222'}))).status,403)
 assert.equal((await cis(request({actionId:'22222222-2222-4222-8222-222222222222',operation:'retry'}))).status,403)
 assert.equal(globalThis.__adminBoundary.privilegedWrites,0)
 await assert.rejects(requireAdminActionAccess({anyOf:['cis.sync.write']}),/Permission denied/)
})
test('explicit global administration remains recognized; inactive or unrelated roles do not grant it',async()=>{
 permissions=[];roles=[{role:'admin',is_active:true}];assert.equal((await getAdminContext()).isAdmin,true)
 permissions=['admin.access'];roles=[];assert.equal((await getAdminContext()).isAdmin,true)
 permissions=[];roles=[{role:'admin',is_active:false},{role:'customer',is_active:true}];assert.equal((await getAdminContext()).isAdmin,false)
})
test('expired login and authority read failures cannot construct privileged operations',async()=>{
 signedIn=false;assert.equal((await replay(request({id:'anything'}))).status,403)
 signedIn=true;readError={message:'authority unavailable'}
 await assert.rejects(getAdminContext(),/authority unavailable/)
 assert.equal(globalThis.__adminBoundary.privilegedWrites,0)
})

test('the integration console passes the viewed queue version and returns the confirmed outcome', async () => {
 permissions=['admin.access','integrations.write']
 const id='22222222-2222-4222-8222-222222222222'
 const updatedAt='2026-12-08T11:00:00.123456+00:00'
 assert.equal((await replay(request({id,updatedAt:'0'}))).status,400)
 assert.equal(globalThis.__adminBoundary.privilegedWrites,0)
 globalThis.__adminBoundary.replay=(actualId,actualUpdatedAt,actorId)=>assert.deepEqual([actualId,actualUpdatedAt,actorId],[id,updatedAt,user.id])
 const confirmed=await replay(request({id,updatedAt}))
 assert.equal(confirmed.status,200)
 assert.deepEqual(await confirmed.json(),{ok:true,status:'pending'})
 globalThis.__adminBoundary.replay=()=>{throw new OpsError('Posten behandlas.',409,{code:'outbox_retry_in_progress'})}
 const claimed=await replay(request({id,updatedAt}))
 assert.equal(claimed.status,409)
 assert.equal((await claimed.json()).code,'outbox_retry_in_progress')
})

test('console admission and unrelated departments never grant operational access', async () => {
  const cases = [
    ['staff',['admin.access'],[]],
    ['customer_service_agent',['admin.access','support.access'],['support']],
    ['staff',['support_tickets.manage'],['support']],
    ['compliance_manager',['admin.access','pricing.read','rbac.read'],['access']],
    ['audit',['admin.access','compliance.read'],['audit']],
    ['audit',['admin.access','audit.read'],['audit']],
    ['staff',['admin.access','integrations.read'],['integrations']],
    ['staff',['admin.access','integrations.write'],['integrations','replay']],
    ['staff',['admin.access','cis.sync.write'],['integrations','sync']],
    ['staff',['admin.access','cis.signature.write'],['integrations','signature']],
  ]
  const all = ['support','access','audit','settlements','integrations','replay','sync','signature']
  for (const [role,grants,allowed] of cases) {
    roles = [{role,is_active:true}]
    permissions = grants
    const ctx = await getAdminContext()
    assert.deepEqual(all.filter(area => canOperate(ctx,area)),allowed)
    for (const area of all) {
      if (allowed.includes(area)) assert.equal((await requireOperationsPage(area)).userId,user.id)
      else await assert.rejects(requireOperationsPage(area),/REDIRECT:\/admin/)
    }
  }
  permissions=['admin.access']
  for (const role of ['admin','super_admin']) {
    roles=[{role,is_active:true,status:'active',company_id:null}]
    const ctx = await getAdminContext()
    assert.ok(all.every(area => canOperate(ctx,area)))
    for (const changes of [{is_active:false},{is_active:null},{company_id:'partner'},{status:'inactive'}]) {
      roles=[{role,is_active:true,...changes}]
      const scoped = await getAdminContext()
      assert.deepEqual(all.filter(area => canOperate(scoped,area)),[])
    }
  }
})

test('CIS retry, cancellation, signatures and portal replay each require the matching write right',async () => {
  const id='22222222-2222-4222-8222-222222222222'
  for (const key of ['admin.access','support.access','integrations.read','integrations.write','cis.sync.write','cis.signature.write']) {
    permissions=['admin.access',key]
    for (const operation of ['retry','cancel','resend_signature']) {
      const expected = operation === 'resend_signature' ? 'cis.signature.write' : 'cis.sync.write'
      const result = await cis(request({actionId:id,operation}))
      assert.equal(result.status,key === expected ? 200 : 403,key+' / '+operation)
    }
    assert.equal((await replay(request({id}))).status,key === 'integrations.write' ? 200 : 403)
  }
  assert.equal(globalThis.__adminBoundary.privilegedWrites,4)
})

test('support actions recheck the department before assignment, status or a private note',async () => {
  const form=new FormData()
  const operation='33333333-3333-4333-8333-333333333333'
  form.set('ticket_id','22222222-2222-4222-8222-222222222222')
  form.set('status','closed')
  form.set('operation',operation)
  form.set('body','Fiktiv intern anteckning')
  const db=globalThis.__adminBoundary.client, from=db.from, rpc=db.rpc
  const updates=[]
  db.from=table=>{
    if (table==='user_roles') return from()
    assert.equal(table,'customer_support_tickets')
    return {update(row){updates.push(row);return this},eq(){return this},select(){return this},single:async()=>({error:null})}
  }
  db.rpc=async (name,args)=>{
    if (name==='gridex_my_permissions_v1') return rpc()
    assert.equal(name,'gridex_save_local_support_note')
    updates.push(args)
    return {data:args.p_operation,error:null}
  }
  permissions=['admin.access','pricing.read']
  for (const action of [assignSupportTicketAction,updateSupportTicketStatusAction,saveLocalSupportNote]) {
    await assert.rejects(action(form),/Forbidden/)
  }
  assert.equal(updates.length,0)
  for (const grants of [['admin.access','support.access'],['support_tickets.manage']]) {
    permissions=grants
    await assignSupportTicketAction(form)
    assert.equal(updates.at(-1).assigned_user_id,user.id)
    assert.equal(updates.at(-1).closed_at,null)
    await updateSupportTicketStatusAction(form)
    assert.equal(updates.at(-1).status,'closed')
    assert.equal(await saveLocalSupportNote(form),'saved')
    assert.equal(globalThis.__adminBoundary.refreshed,'/admin/support-tickets')
  }
})

test('support filters use database priorities and the status control follows assignment',async () => {
  const {default:page} = await import('../app/admin/support-tickets/page.tsx')
  const {renderToStaticMarkup} = await import('react-dom/server')
  const db = globalThis.__adminBoundary.client, from = db.from
  const ticket = {id:'22222222-2222-4222-8222-222222222222',subject:'Obetald faktura',
    priority:'normal',status:'open',assigned_user_id:null}
  const filters = []
  db.from = table => {
    if (table === 'user_roles') return from()
    if (table === 'customer_support_messages') {
      return {select(){return this},eq(){return this},order(){return this},returns:async()=>({data:[]})}
    }
    assert.equal(table,'customer_support_tickets')
    return {
      select(){return this},order(){return this},limit(){return this},
      update(row){Object.assign(ticket,row);return this},single:async()=>({data:{id:ticket.id}}),
      eq(key,value){filters.push([key,value]);return this},is(key,value){return this.eq(key,value)},
      returns:async()=>({data:[{...ticket}]}),
    }
  }
  async function render(searchParams) {
    filters.length = 0
    return page({searchParams:Promise.resolve(searchParams)})
  }
  const priorities = {urgent:'Brådskande',high:'Hög',normal:'Normal',low:'Låg'}
  for (const [priority,label] of Object.entries(priorities)) {
    ticket.priority = priority
    const html = renderToStaticMarkup(await render({priority,status:'open',scope:'unassigned'}))
    assert.deepEqual(filters,[['status','open'],['priority',priority],['assigned_user_id',null]])
    assert.ok(html.includes('<option value="'+priority+'" selected="">'+label+'</option>'))
    assert.ok(html.includes('>'+label+'</span>'))
    assert.doesNotMatch(html,/value="medium"/)
  }
  await render({priority:'medium'})
  assert.deepEqual(filters,[['priority','normal']])
  await render({priority:'unexpected',status:'constructor',scope:'unknown'})
  assert.deepEqual(filters,[])

  // A defaultValue alone leaves React's uncontrolled select on the old status after revalidation.
  function statusControl(node) {
    if (Array.isArray(node)) return node.map(statusControl).find(Boolean)
    if (!node?.props) return
    if (node.type==='select' && node.props.id==='status-'+ticket.id) return node
    return statusControl(node.props.children)
  }
  const before = statusControl(await render({}))
  const form = new FormData()
  form.set('ticket_id',ticket.id)
  await assignSupportTicketAction(form)
  const after = statusControl(await render({scope:'mine'}))
  assert.deepEqual(filters,[['assigned_user_id',user.id]])
  assert.equal(before.props.defaultValue,'open')
  assert.equal(after.props.defaultValue,'waiting_on_internal')
  assert.notEqual(after.key,before.key)
  form.set('status','constructor')
  await assert.rejects(updateSupportTicketStatusAction(form),/Invalid status/)
  assert.equal(ticket.status,'waiting_on_internal')
})

test('billing keeps the selected environment and status through filters and reloads',async t => {
  const {default:page} = await import('../app/admin/billing/page.tsx')
  const {renderToStaticMarkup} = await import('react-dom/server')
  const db = globalThis.__adminBoundary.client, from = db.from
  db.from = table => ({...from(table),limit:async()=>({data:roles})})
  permissions = ['admin.access']
  const environment = {GRIDEX_CHARGING_AUTH_URL:'https://fixture.supabase.co',
    GRIDEX_CHARGING_READER:'fixture',GRIDEX_CHARGING_PUBLISHABLE_KEY:'fixture'}
  for (const [key,value] of Object.entries(environment)) {
    const saved = process.env[key]
    process.env[key] = value
    t.after(()=>{if(saved===undefined)delete process.env[key];else process.env[key]=saved})
  }
  const calls = []
  const at = '2026-03-05T19:00:00Z'
  t.mock.method(globalThis,'fetch',async (_,init)=>{
    const query = JSON.parse(init.body)
    calls.push(query)
    const test = query.test_mode
    const kind = test ? 'customer.subscription.deleted' : 'invoice.payment_failed'
    return Response.json({test,asOf:at,linked:test?null:7,done:0,pending:1,failed:1,
      events:[{state:query.event_status,kind,at,attempts:1,reason:null}]})
  })
  const render = async (mode,status) => renderToStaticMarkup(await page({searchParams:Promise.resolve({mode,status})}))
  await assert.rejects(render('test','failed'),/REDIRECT:\/admin/)
  assert.deepEqual(calls,[])
  roles = [{role:'super_admin',is_active:true}]
  for (const [mode,status] of [['test','pending'],['live','failed']]) {
    const html = await render(mode,status)
    assert.deepEqual(calls.at(-1),{test_mode:mode==='test',event_status:status})
    assert.equal(html.includes('Abonnemang avslutat'),mode==='test')
    assert.equal(html.includes('Fakturabetalning nekad'),mode==='live')
    assert.equal(html.includes('Kopplade konton'),mode==='live')
    assert.ok(html.includes('name="mode" value="'+mode+'"'))
    assert.ok(html.includes('name="status" value="'+status+'"'))
    for (const filter of ['pending','failed','done','all']) {
      assert.ok(html.includes('/admin/billing?mode='+mode+'&amp;status='+filter))
    }
  }
})

test('pricing CSV is gated and respects action, limit and the entire Swedish daylight-saving transition day', async () => {
  const db=globalThis.__adminBoundary.client, from=db.from
  const calls=[]
  db.from=table=>{
    if (table==='user_roles') return from()
    assert.equal(table,'pricing_version_audit')
    return {
      select(){return this},order(){return this},limit(value){calls.push(['limit',value]);return this},
      eq(...pair){calls.push(pair);return this},gte(...pair){calls.push(['gte',...pair]);return this},
      lt(...pair){calls.push(['lt',...pair]);return this},returns:async()=>({data:[],error:null}),
    }
  }
  const exportRequest=query=>auditExport(new Request('https://example.invalid/admin/audit/pricing/export?'+query))
  permissions=['admin.access','pricing.read']
  assert.equal((await exportRequest('')).status,403)
  permissions=['admin.access','audit.read']
  for (const query of ['from=2026-02-30','limit=999','action=publish&action=unpublish','from=2026-05-01&to=2026-04-30']) {
    assert.equal((await exportRequest(query)).status,400)
  }
  assert.equal(calls.length,0)
  const result=await exportRequest('action=publish&from=2026-03-29&to=2026-03-29&limit=20')
  assert.equal(result.status,200)
  assert.deepEqual(calls,[
    ['limit',20],['action','publish'],['gte','performed_at','2026-03-28T23:00:00.000Z'],
    ['lt','performed_at','2026-03-29T22:00:00.000Z'],
  ])
})

test('integration console renders only permitted operations and performs no diagnostics before authorization',async () => {
  const {readFile} = await import('node:fs/promises')
  const {runInThisContext} = await import('node:vm')
  const {default:ts} = await import('typescript')
  const {renderToStaticMarkup} = await import('react-dom/server')
  const {outputText}=ts.transpileModule(await readFile(new URL('../app/admin/integrations/page.tsx',import.meta.url),'utf8'),{
    fileName:'page.tsx',compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},
  })
  let diagnostics=0, missingPortal={count:2}
  const db=globalThis.__adminBoundary.client, from=db.from
  db.from=table=>{
    if(table==='user_roles') return from()
    if(table==='checkout_missing_portal_jobs') return {select(column,options) {
      assert.equal(column,'submission_attempt_id')
      assert.deepEqual(options,{head:true,count:'exact'})
      return missingPortal
    }}
    const sample={id:user.id,created_at:'2026-03-29T11:00:00Z',status:'failed',signup_order_id:'demo'}
    return {select(){return this},order(){return this},limit(){return this},in(){return this},lte(){return this},
      count:1,maybeSingle:async()=>({data:null}),returns:async()=>({data:table==='integration_sync_jobs' ? [] : [sample]})}
  }
  const modules={
    'react/jsx-runtime':await import('react/jsx-runtime'),
    '@/lib/admin/operationsAccess':{canOperate},
    '@/lib/admin/operationsPage':{requireOperationsPage},
    '@/lib/supabase/service':{supabaseService:db},
    '@/components/admin/CisActionButton':{default:({operation})=>'control-'+operation+' '},
    '@/components/admin/PortalOutboxReplayButton':{default:()=> 'control-replay'},
    '@/lib/ops/config':{getGridexConfigurationStatus:()=>{diagnostics++;return {}}},
    '@/lib/ops/readiness':{checkOpsIntegrationReadiness:async()=>({checks:{},scopes:[],probes:[],upstreamContractGaps:[],webhook:{}})},
    '@/lib/ops/portalReadiness':{checkOpsCustomerPortalReadiness:async()=>({scopes:[],probes:[],support:{probes:[]}})},
    '@/lib/ops/client':{fetchOpsPublicContractDiagnostics:async()=>({items:[]})},
  }
  const page={}
  runInThisContext('(function(exports,require){'+outputText+'})')(page,name=>modules[name])
  permissions=['admin.access','support.access']
  await assert.rejects(page.default(),/REDIRECT:\/admin/)
  assert.equal(diagnostics,0)
  for(const [grant,expected] of [
    ['integrations.read',[]],['cis.sync.write',['retry','cancel']],
    ['cis.signature.write',['resend_signature']],['integrations.write',['replay']],
  ]){
    permissions=['admin.access',grant]
    const html=renderToStaticMarkup(await page.default())
    assert.match(html,/Signerade avtal utan köad koppling till Mina sidor \(2\)/)
    assert.deepEqual([...html.matchAll(/control-(\w+)/g)].map(match=>match[1]),expected)
  }
  missingPortal={count:0}
  assert.doesNotMatch(renderToStaticMarkup(await page.default()), /Signerade avtal utan köad/)
  missingPortal={error:{message:'hidden database details'}}
  const unavailable=renderToStaticMarkup(await page.default())
  assert.match(unavailable,/Det gick inte att kontrollera om signerade avtal/)
  assert.doesNotMatch(unavailable,/hidden database details/)
})

test('agreement history reads projected columns in two stages without requiring a PostgREST relationship',async t=>{
  const {readAgreementHistory} = await import('../app/admin/audit/agreements/history.ts')
  const {supabaseService} = await import('@/lib/supabase/service')
  const id = '11111111-2222-4333-8444-555555555555'
  const other = '11111111-2222-4333-8444-666666666666'
  const sourceCalls = []
  const acceptance = {id:'row',document_slug:'terms',document_version:'v3',agreement_id:id,user_id:user.id}
  const acceptanceData = [acceptance,{...acceptance,id:'duplicate'},{...acceptance,id:'detached',agreement_id:null},
    {...acceptance,id:'mismatch',user_id:other},{...acceptance,id:'unreadable',agreement_id:other}]
  const sampleAgreement = {id,user_id:user.id,first_name:'Test',last_name:'Kund',sign_method:'email',status:'finalized'}
  let errorTable=null, verified=false
  const database = source => ({from(table) {
    if (table==='user_roles') {
      return {select(){return this},eq(){return this},limit:async()=>({data:verified ? [{role:'super_admin'}] : []})}
    }
    sourceCalls.push([source,table])
    return {
      select(columns) {
        assert.equal(columns,table==='legal_acceptances' ? 'id,user_id,agreement_id,document_slug,document_version,accepted_at'
          : 'id,user_id,first_name,last_name,sign_method,status')
        return this
      },
      order(){return this},limit(n){assert.equal(n,200);return this},
      in(key,values){assert.equal(key,'id');assert.deepEqual(values,[id,other]);return this},
      returns:async()=>errorTable===table ? {error:{message:'hidden database details'}} :
        {data:table==='legal_acceptances'?acceptanceData:[sampleAgreement]},
    }
  }})
  supabaseService.from=database('elevated').from
  t.after(()=>delete supabaseService.from)
  const actor={userId:user.id,permissions:['admin.access','audit.read'],roles:['auditor'],supabase:database('scoped')}
  await assert.rejects(readAgreementHistory({...actor,permissions:['admin.access']}),/Forbidden/)
  assert.equal(sourceCalls.length,0)
  const history=await readAgreementHistory(actor)
  assert.deepEqual(history.rows.map(item=>item.agreement?.id),[id,id,undefined,undefined,undefined])
  assert.deepEqual(sourceCalls,[['scoped','legal_acceptances'],['scoped','contract_agreements']])
  actor.roles=['super_admin']
  await readAgreementHistory(actor)
  assert.equal(sourceCalls.at(-1)[0],'scoped')
  verified=true
  await readAgreementHistory(actor)
  assert.deepEqual(sourceCalls.slice(-2),[['elevated','legal_acceptances'],['elevated','contract_agreements']])
  errorTable='contract_agreements'
  const partial=await readAgreementHistory(actor)
  assert.equal(partial.partial,true)
  assert.ok(partial.rows.every(item=>item.agreement===null))
  errorTable='legal_acceptances'
  assert.equal(await readAgreementHistory(actor),null)
  assert.equal(sourceCalls.at(-1)[1],'legal_acceptances')
})

test('agreement history shows scoped links and clear failures without raw database errors or technical data',async ()=>{
  const {readFile} = await import('node:fs/promises')
  const {runInThisContext} = await import('node:vm')
  const {default:ts} = await import('typescript')
  const {renderToStaticMarkup} = await import('react-dom/server')
  const {createElement} = await import('react')
  const {outputText}=ts.transpileModule(await readFile(new URL('../app/admin/audit/agreements/page.tsx',import.meta.url),'utf8'),{
    fileName:'page.tsx',compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},
  })
  let mode='ok'
  const agreement = {id:'test-id',first_name:'Test',last_name:'Kund',user_id:user.id,status:'finalized',sign_method:'bankid'}
  const modules={
    'react/jsx-runtime':await import('react/jsx-runtime'),
    'next/link':{default:({href,children})=>createElement('a',{href},children)},
    '@/lib/admin/guards':await import('../lib/admin/guards.ts'),
    '@/lib/admin/operationsPage':{requireOperationsPage},
    '@/lib/admin/serviceAreas':await import('../lib/admin/serviceAreas.ts'),
    '@/packages/mobile-foundation/src/customerDetails':await import('../packages/mobile-foundation/src/customerDetails.ts'),
    './history':{readAgreementHistory:async()=>{
      if(mode==='error') throw new Error('hidden database details')
      return {partial:mode==='partial',rows:[{row:{id:'demo',document_slug:'terms',document_version:'v4',
        ip_address:'192.0.2.1',user_agent:'private user agent',document_hash:'sensitive-hash'},
        agreement:mode==='partial'?null:agreement}]}
    }},
  }
  const page={}
  runInThisContext('(function(exports,require){'+outputText+'})')(page,name=>modules[name])
  const render=async()=>renderToStaticMarkup(await page.default())
  permissions=['admin.access','audit.read']
  const html=await render()
  assert.match(html,/Test Kund/)
  assert.match(html,/Avtalsvillkor/)
  assert.doesNotMatch(html,/192\.0\.2\.1|private user agent|sensitive-hash|test-id|Öppna kund|Öppna avtal/)
  permissions.push('agreements.read')
  assert.match(await render(),/Öppna avtal/)
  assert.match(await render(),/Öppna kund/)
  mode='partial'
  assert.match(await render(),/Vissa avtalsuppgifter kunde inte hämtas/)
  mode='error'
  const unavailable=await render()
  assert.match(unavailable,/Godkännandena kunde inte hämtas/)
  assert.doesNotMatch(unavailable,/hidden database details|Inga godkännanden hittades/)
})
