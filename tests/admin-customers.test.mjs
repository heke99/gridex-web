import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInThisContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const native = createRequire(import.meta.url)
const id = n => '11111111-2222-4333-8444-' + String(n).padStart(12,'0')
const customer = id(1), fresh = id(2), staff = id(3), mixed = id(4), override = id(5), partner = id(6)
const date = '2026-03-05T19:00:00Z'

// Load the real routes, account classifier, list and detail queries with an isolated,
// read-only Supabase substitute. Keep Next navigation and form writes outside the fixture.
function fixture(permissions = ['admin.access','customers.write','agreements.read']) {
  const calls = []
  const tables = {
    user_roles: [customer,fresh,mixed,override,partner].map(user_id => ({user_id,role:'customer'}))
      .concat([{user_id:staff,role:'admin'},{user_id:mixed,role:'support',is_active:false}]),
    user_permissions:[],user_permission_overrides:[{user_id:override}],company_memberships:[{user_id:partner}],admin_users:[],
    user_profiles:[
      {id:customer,email:'sara@example.invalid',full_name:'Sara Sjö',user_status:'active',created_at:date},
      {id:fresh,email:'ny@example.invalid',full_name:'Ny kund',user_status:'inactive',created_at:date},
      {id:mixed,email:'mixed@example.invalid',full_name:'Personal'},
    ],
    customer_profiles:[
      {user_id:customer,full_name:'Sara Sjö',first_name:'Sara',last_name:'Sjö',customer_number:'K-915',company_name:'Exempelföretaget',created_at:date},
      {user_id:staff,full_name:'Chef'}, {user_id:mixed,full_name:'Personal'},
    ],
    contract_agreements:[{id:id(101),user_id:customer,first_name:'Sara',last_name:'Sjö',created_at:date,
      personal_number:'19000101-1234',agreement_reference:'OLD-123',email_signed_at:date,activated_at:date}],
    customer_contract_portal_links:[
      {id:id(102),agreement_id:id(101),user_id:customer,status:'terminated',created_at:date},
      {id:id(103),user_id:customer,contract_name:'Rörligt',status:'active',created_at:'2026-04-01T10:00:00Z',contract_external_ref:'OPS123'},
    ],
    legal_acceptances:[{id:id(200),agreement_id:id(101),type:'terms',accepted_at:date}],
    customer_documents:[{id:id(300),user_id:customer,title:'Välkommen',created_at:date}],
    customer_activity_events:[{id:id(400),user_id:customer,summary:'Kundhändelse',event_at:date}],
  }
  const db = {from(table) {
    const call = {table,filters:[]}
    calls.push(call)
    return {
      select(columns) { call.columns = columns; return this },
      order() { return this },
      range(start,end) { call.start=start; call.end=end; return this },
      in(field,values) { call.field=field; call.values=values; call.filters.push(row => values.includes(row[field])); return this },
      eq(field,value) { return this.in(field,[value]) },
      returns() {
        if (!tables[table]) return {error:{code:'PGRST205'}}
        assert.doesNotMatch(call.columns,/last_login_at|total_logins|storage_path|payload/)
        const rows = tables[table].filter(row => call.filters.every(match => match(row)))
          .map(row => call.columns === '*' ? row : Object.fromEntries(call.columns.split(',').map(key => [key,row[key]])))
        // Simulate a low PostgREST response cap independent of the requested page size.
        return {data:structuredClone(rows.slice(call.start,Math.min(call.start+2,call.end+1))), count:rows.length}
      },
    }
  }}
  const modules = {
    '@/lib/supabase/service': {supabaseService:db},
    '@/lib/admin/guards': {canAccessByRule: (ctx,rule) => rule.anyOf.some(name => ctx.permissions.includes(name)),requireAdminPageAccess:async ({anyOf}) => {
      if (!permissions.some(name => anyOf.includes(name))) throw new Error('Forbidden')
      return {permissions}
    }},
    '@/app/admin/users/CustomerAccountForm': {
      default:() => createElement('details',{id:'skapa-kund'}),
      CustomerAccountControls:({userId}) => createElement('span',{'data-account':userId}),
    },
    'react/jsx-runtime':native('react/jsx-runtime'),
    'next/link': {default:({href,children}) => createElement('a',{href},children)},
    'next/navigation': {notFound:() => { throw new Error('Not found') }},
  }
  function load(path) {
    const source = readFileSync(new URL('../' + path,import.meta.url),'utf8')
    const {outputText} = ts.transpileModule(source,{fileName:path,compilerOptions:{
      module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
    }})
    const exports = {}
    runInThisContext('(function(exports,require){' + outputText + '})',{filename:path})(exports,name => {
      assert.ok(Object.hasOwn(modules,name),name)
      return modules[name]
    })
    return exports
  }
  modules['@/lib/admin/serviceAreas'] = load('lib/admin/serviceAreas.ts')
  modules['@/lib/admin/accountAccess'] = load('lib/admin/accountAccess.ts')
  const api = modules['@/lib/admin/customerAdmin'] = load('lib/admin/customerAdmin.ts')
  modules['@/packages/mobile-foundation/src/customerDetails'] = load('packages/mobile-foundation/src/customerDetails.ts')
  modules['./navigation'] = modules['../navigation'] = load('app/admin/customers/navigation.ts')
  const index = load('app/admin/customers/page.tsx').default
  const detail = load('app/admin/customers/[id]/page.tsx').default
  return {api,calls,tables,
    list:async searchParams => renderToStaticMarkup(await index({searchParams})),
    card:async (id,searchParams) => renderToStaticMarkup(await detail({params:{id},searchParams})),
  }
}

test('customer-only scope precedes reads, including mixed or past staff roles and direct links',async () => {
  const {calls,api,card} = fixture()
  const overview = await api.getCustomerAdminOverview()
  assert.deepEqual(overview.cards.map(c => c.userId),[customer,fresh])
  assert.equal(overview.cards[0].fullName,'Sara Sjö')
  for (const call of calls.filter(c => ['customer_profiles','user_profiles','customer_contract_portal_links'].includes(c.table))) {
    assert.deepEqual(call.values,[customer,fresh])
  }
  calls.length=0
  for (const blocked of [mixed,staff,override,partner,'bad-id',id(999)]) {
    await assert.rejects(card(blocked),/Not found/)
  }
  assert.equal(calls.some(c => c.table.endsWith('profiles')),false)
})

test('new accounts are searchable before the first portal profile, including inactive accounts',async () => {
  const {list,card} = fixture()
  const html = await list({q:'NY@EXAMPLE.INVALID'})
  assert.match(html,/Ny kund/)
  assert.match(html,/Inaktivt konto/)
  assert.match(html,/href="#skapa-kund"/)
  assert.match(html,/id="skapa-kund"/)
  assert.ok(html.includes('/admin/customers/'+fresh+'?q=NY%40EXAMPLE.INVALID'))
  const details = await card(fresh,{q:'NY@EXAMPLE.INVALID'})
  assert.ok(details.includes('data-account="'+fresh+'"'))
  assert.match(details,/ny@example.invalid/)
  assert.match(details,/href="\/admin\/customers\?q=NY%40EXAMPLE.INVALID"/)
})

test('search finds account, company, number, historical agreement and portal reference',async () => {
  const {api,list,calls} = fixture()
  for (const q of [customer,'sara   SJÖ','K-915','exempelföretaget','190001011234','OLD-123','OPS123']) {
    const result = await api.getCustomerAdminOverview(q)
    assert.deepEqual(result.cards.map(c => c.userId),[customer],q)
  }
  assert.equal((await api.getCustomerAdminOverview('19000101')).matches,0)
  assert.equal(calls.some(call => call.columns.includes('personal_number')),false)
  const html = await list({q:['a','b'],page:'NaN'})
  assert.doesNotMatch(html,/19000101-1234|mixed@example|Personal/)
  assert.match(await list({q:'nobody'}),/Inga träffar/)
})

test('projected contract is counted once, signed date survives a newer unsigned contract, and only local links open',async () => {
  const {api,card,calls} = fixture()
  const result = await api.getCustomerAdminDetail(customer)
  assert.equal(result.card.agreementsCount,2)
  assert.equal(result.card.activeAgreementsCount,1)
  assert.equal(result.card.latestSignedAt,date)
  assert.equal(result.card.latestAcceptedTermsAt,date)
  assert.deepEqual(calls.find(c => c.table==='legal_acceptances').values,[id(101)])
  assert.deepEqual(calls.find(c => c.table==='customer_activity_events').values,[customer])
  const html = await card(customer)
  assert.ok(html.includes('/admin/agreements/'+id(101)))
  assert.ok(!html.includes('/admin/agreements/'+id(103)))
  assert.match(html,/Kundhändelse/)
  assert.match(html,/OPS123/)
})

test('filters and pagination preserve the search and show accounts beyond the response cap',async () => {
  const {tables,list,api} = fixture()
  for (let i=20;i<44;i++) tables.user_roles.push({user_id:id(i),role:'customer'})
  const result = await api.getCustomerAdminOverview('',1000)
  assert.equal(result.matches,26)
  assert.equal(result.page,2)
  assert.equal(result.cards.length,1)
  for (const filter of ['active','signed','documents']) {
    assert.equal((await api.getCustomerAdminOverview('',1,filter)).matches,1)
  }
  assert.match(await list({page:'2'}),/Föregående/)
  assert.match(await list({q:'K-915',filter:'active'}),/q=K-915&amp;filter=active/)
})

test('read-only viewers have no editing controls, unauthorized visits perform no database reads',async () => {
  for (const permissions of [['agreements.read'],['admin.access','support.access'],['agreements.write','customers.write']]) {
    const {list,card} = fixture(permissions)
    assert.doesNotMatch(await list({}),/skapa-kund/)
    assert.doesNotMatch(await card(customer),/data-account/)
  }
  const {list,card,calls} = fixture(['admin.access'])
  await assert.rejects(list({}),/Forbidden/)
  await assert.rejects(card(customer),/Forbidden/)
  assert.equal(calls.length,0)
})
