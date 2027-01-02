import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { renderToStaticMarkup } from 'react-dom/server'
import { loginWithPassword } from '../app/login/actions.ts'
import Contracts from '../app/dashboard/contracts/page.tsx'
import Support from '../app/dashboard/support/page.tsx'
import { submitSupportTicket } from '../app/dashboard/support/actions.ts'
import { GET as webContracts } from '../app/api/web/customer/contracts/route.ts'
import { GET as webInvoiceDetail } from '../app/api/web/customer/invoices/[id]/route.ts'
import { GET as webDocument } from '../app/api/web/customer/invoices/[id]/documents/[documentRef]/route.ts'
import { GET as webInvoices } from '../app/api/web/customer/invoices/route.ts'
import { GET as webConsumption } from '../app/api/web/customer/consumption/route.ts'
import { POST as moveOut, GET as moveHistory } from '../app/api/web/customer/move-out/route.ts'
import { GET as contracts } from '../app/api/mobile/customer/contracts/route.ts'
import { GET as sites } from '../app/api/mobile/customer/sites/route.ts'
import { GET as appInvoiceDetail } from '../app/api/mobile/customer/invoices/[id]/route.ts'
import { GET as appDocument } from '../app/api/mobile/customer/invoices/[id]/documents/[documentRef]/route.ts'
import { parseInvoiceDetail } from '../apps/mobile/src/detailData.ts'
import { GET as invoices } from '../app/api/mobile/customer/invoices/route.ts'
import { GET as consumption } from '../app/api/mobile/customer/consumption/route.ts'
import { GET as cases, POST as createCase } from '../app/api/mobile/customer/support/route.ts'
import { createAccountFetch } from '../apps/mobile/src/accountFetch.ts'
import { parseCustomerRows } from '../apps/mobile/src/customerData.ts'
import { customerEndpoint, contractWebUrl, moveOutWebUrl } from '../apps/mobile/src/customerEndpoint.ts'
import { moveOutDateBounds } from '../lib/website/businessDate.ts'
import { readCustomerWriteResponse } from '../lib/customerPortal/writeResponse.ts'

const origin = 'https://portal.invalid'
const from = '2026-11-01T00:00:00.000Z'
const to = '2026-11-08T00:00:00.000Z'
const page = { has_more: false, next_cursor: null }
const facility = 'facility_' + randomUUID()
const contract = { contract_reference: 'contract_' + randomUUID(), contract_name: 'Elavtal', status: 'active',
  start_date: '2026-10-01', facility_reference: facility, notice_days: 14, price_area: 'SE3', energy_direction: 'consumption' }
const site = { facility_reference: facility, facility_id: 'test-' + randomUUID() }
const documentRef = 'document_' + randomUUID()
const invoice = { invoice_reference: 'invoice_' + randomUUID(), amount_inc_vat: 125, amount_ex_vat: 100, vat_amount: 25, currency: 'SEK', status: 'issued' }
const profile = { customer_number: 'test-' + randomUUID() }
const user = { id: randomUUID(), email: [randomUUID(), new URL(origin).hostname].join('@'), email_confirmed_at: from }

function scoped(identity) {
  assert.equal(identity.userId, user.id)
  assert.equal(identity.customerNumber, profile.customer_number)
}

function movementStorage(records) {
  const filters = {}
  let update
  return {
    select() { return this }, order() { return this }, limit() { return this }, not() { return this },
    eq(key, value) { filters[key] = value; return this },
    insert(row) { records.push({ id: randomUUID(), ...row }); return this },
    update(row) { update = row; return this },
    matching() { return records.filter(row => Object.entries(filters).every(([key, value]) => row[key] === value)) },
    async maybeSingle() { return { data: this.matching()[0] ?? null } },
    async returns() { return { data: this.matching() } },
    then(resolve) {
      const rows = this.matching()
      assert.equal(rows.length, 1)
      Object.assign(rows[0], update)
      resolve({ error: null })
    },
  }
}

function fixture() {
  const token = randomUUID()
  const records = [], tickets = [], moves = []
  let signedIn = false
  function fromTable(table) {
    assert.equal(table, 'customer_profiles')
    return {
      select() { return this },
      eq(key, value) { assert.equal(key, 'user_id'); assert.equal(value, user.id); return this },
      async maybeSingle() { return { data: profile } },
    }
  }
  return {
    token, records, tickets, moves,
    client: {
      auth: {
        async signInWithPassword({ email }) { signedIn = email === user.email; return { error: null } },
        async getUser() { return { data: { user: signedIn ? user : null } } },
      },
      from: fromTable,
      async rpc(name) { assert.equal(name, 'gridex_my_log_login_v1'); return { error: null } },
    },
    createClient: () => ({
      auth: { getUser: async access => ({ data: { user: access === token ? user : null } }) },
      from: fromTable,
    }),
    priceHistory(table) {
      assert.equal(table, 'customer_portal_write_outbox')
      return movementStorage(records)
    },
    async bundle(identity) {
      scoped(identity)
      return { profile, contracts: [contract], sites: [site], invoices: [invoice], documents: [], events: [],
        legalAcceptances: [], powersOfAttorney: [], notifications: [], meteringValues: [] }
    },
    async resource(identity, name, reference, query) {
      scoped(identity)
      if (name === 'invoices' && reference) {
        assert.equal(reference, invoice.invoice_reference)
        if (query) assert.equal(query.get('document_reference'), documentRef)
        const link = new URL('/storage/v1/object/sign/customer-documents/test.pdf', origin)
        link.searchParams.set('token', randomUUID())
        return { data: { invoice, lines: [{ line_reference: 'line_one', amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125 }],
          documents: [{ document_reference: documentRef, secure_url: link.href, document_type: 'invoice_pdf' }] } }
      }
      const rows = { contracts: [contract], invoices: [invoice], sites: [site] }[name]
      assert.ok(rows)
      return { data: rows, page }
    },
    async scoped(path, identity, init) {
      scoped(identity)
      const url = new URL(path, origin)
      if (url.pathname.endsWith('/termination')) {
        if(this.termination) return this.termination(JSON.parse(init.body))
        const { OpsError } = await import('../lib/ops/errors.ts')
        throw new OpsError('Not enabled',403,{code:'api_scope_missing'})
      }
      if (url.pathname.endsWith('/support/cases')) {
        if (init?.method !== 'POST') return { data: tickets, page }
        const data = JSON.parse(init.body)
        const key = init.headers.get('idempotency-key')
        assert.ok(key)
        const existing = tickets.find(row => row.intent === key)
        if (existing) return { data: existing }
        const row = { ...data, case_reference: 'support_case_' + randomUUID(), description: data.message,
          status: 'received', created_at: from, updated_at: from, intent: key }
        tickets.push(row)
        return { data: row }
      }
      const meta = { snapshot_revision: 'synthetic-revision' }
      if (url.pathname.endsWith('/sites')) return { data: { sites: [site],
        metering_points: [{ metering_point_reference: 'meter_one', facility_reference: facility }],
        delivery_access: { version: 'customer-supply-periods-v1', complete: true, windows: [
          { facility_reference: facility, metering_point_reference: 'meter_one', from, to: null },
        ] } }, page: { sites: page }, meta }
      assert.equal(url.searchParams.get('facility_id'), site.facility_id)
      return { data: [{ metering_value_reference: 'reading_one', metering_point_reference: 'meter_one',
        period_start: from, period_end: '2026-11-01T00:15:00Z', quantity_kwh: 2.5,
        revision_status: 'current', direction: 'consumption', unit: 'kWh', status: 'stored' }], meta, page }
    },
    async move({ identity, moveOut, idempotencyKey }) {
      scoped(identity)
      moves.push(idempotencyKey)
      return { ok: true, data: { ...moveOut, status: 'submitted', completion_reference: 'receipt_' + randomUUID(),
        contract_reference: moveOut.customer_contract_reference } }
    },
  }
}

const form = entries => {
  const result = new FormData()
  for (const [key, value] of Object.entries(entries)) result.set(key, value)
  return result
}

async function body(response, status = 200) {
  const data = await response.json()
  assert.equal(response.status, status, new URL(response.url || origin).pathname + ' ' + (data.code ?? ''))
  return data
}

function install(t) {
  const state = fixture()
  globalThis.__mobileReadFixture = globalThis.__customerJourney = state
  const old = { ...process.env }
  t.after(() => {
    delete globalThis.__customerJourney
    delete globalThis.__mobileReadFixture
    Object.keys(process.env).filter(key => !(key in old)).forEach(key => delete process.env[key])
    Object.assign(process.env, old)
  })
  Object.assign(process.env, { GRIDEX_MOBILE_API_ENABLED: 'true', GRIDEX_MOBILE_CONFIG_ENABLED: 'false',
    GRIDEX_MOBILE_DOCUMENT_ORIGINS: origin, NEXT_PUBLIC_SUPABASE_URL: origin, NEXT_PUBLIC_SUPABASE_ANON_KEY: randomUUID() })
  return state
}

test('Mina sidor och appen följer samma kund genom avtal, mätning, faktura, ärende, flytt och uppsägningsbegäran', async t => {
  const state = install(t)
  const web = path => new Request(new URL('/api/web/customer/' + path, origin))
  const credentials = { email: user.email, password: randomUUID() }
  assert.equal((await webContracts(web('contracts'))).status, 401)
  await assert.rejects(loginWithPassword(form({ ...credentials, next: '/mina-sidor' })), /REDIRECT:\/mina-sidor/)
  const { createClient } = createRequire(import.meta.url)('@supabase/supabase-js')
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(new URL(input).pathname, '/auth/v1/token')
    assert.ok(JSON.parse(init.body).email === user.email)
    return Response.json({ user, access_token: state.token, refresh_token: randomUUID(), expires_in: 3600, token_type: 'bearer' })
  })
  const mobile = createClient(origin, randomUUID(), { auth: { persistSession: false, autoRefreshToken: false,
    detectSessionInUrl: false }, global: { fetch: createAccountFetch().fetch } })
  const { data: { session } } = await mobile.auth.signInWithPassword(credentials)
  assert.ok(session?.user.id === user.id)
  const app = (path, data, query = '') => new Request(customerEndpoint(origin, path) + query, {
    headers: { authorization: 'Bearer ' + session.access_token, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
  })
  const [webAgreement] = (await body(await webContracts(web('contracts')))).data
  const [agreement] = parseCustomerRows('contracts', await body(await contracts(app('contracts'))))
  assert.equal(agreement.reference, webAgreement.contract_reference)
  assert.equal(agreement.noticeDays, 14)
  const [mobileSite] = parseCustomerRows('sites', await body(await sites(app('sites'))))
  assert.equal(mobileSite.reference, facility)
  const query = '?' + new URLSearchParams({ facility, from, to })
  const browserUsage = await body(await webConsumption(web('consumption' + query)))
  const mobileUsage = await body(await consumption(app('consumption', null, query)))
  assert.equal(browserUsage.data.consumption.totalKwh, 2.5)
  assert.deepEqual(mobileUsage.data.consumption, browserUsage.data.consumption)
  const [bill] = parseCustomerRows('invoices', await body(await invoices(app('invoices'))))
  const [webBill] = (await body(await webInvoices(web('invoices')))).data
  assert.equal(bill.reference, webBill.invoice_reference)
  assert.equal(bill.amount, webBill.total_amount)
  assert.equal(bill.amount, 125)
  const context = { params: Promise.resolve({ id: bill.reference, documentRef }) }
  const route = 'invoices/' + bill.reference
  const screen = parseInvoiceDetail(await body(await appInvoiceDetail(app(route), context)), bill.reference)
  const { data: browserBill } = await body(await webInvoiceDetail(web(route), context))
  assert.equal(screen.vatAmount, 25)
  assert.deepEqual(browserBill.lines, screen.lines)
  assert.equal(screen.lines[0].amountIncVat, 125)
  assert.deepEqual(browserBill.documents, screen.documents)
  assert.equal(screen.documents[0].available, true)
  assert.ok(!JSON.stringify(browserBill).includes('token='))
  const document = route + '/documents/' + documentRef
  const open = await webDocument(web(document), context)
  assert.equal(open.status, 302)
  const fresh = (await body(await appDocument(app(document), context))).data.invoiceDocument[0]
  assert.equal(fresh.reference, documentRef)
  assert.ok(open.headers.get('location') && open.headers.get('location') !== fresh.url)
  assert.equal(new URL(open.headers.get('location')).pathname, new URL(fresh.url).pathname)
  const created = await body(await createCase(app('support', { title: 'Avläsning', message: 'Kan ni förklara mätperioden?' })), 201)
  const [ticket] = parseCustomerRows('support', await body(await cases(app('support'))))
  assert.equal(ticket.reference, created.data.supportCase.reference)

  const handoff = new URL(moveOutWebUrl(origin, mobileSite.reference))
  assert.equal(handoff.hash, '#flyttanmalan')
  const move_out = { facility_reference: handoff.searchParams.get('flytt'), requested_move_out_date: moveOutDateBounds().max,
    customer_contract_reference: agreement.reference }
  const submitMove = () => moveOut(new Request(web('move-out'), { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ move_out, client_operation_id: 'move-out-v2:' + randomUUID() }) }))
  const first = await readCustomerWriteResponse(await submitMove())
  assert.equal(first.moveOutReceipt?.facility_reference, facility)
  assert.deepEqual((await readCustomerWriteResponse(await submitMove())).moveOutReceipt, first.moveOutReceipt)
  assert.equal(state.moves.length, 1)
  assert.deepEqual((await body(await moveHistory())).data[0].receipt, first.moveOutReceipt)

  const url = new URL(contractWebUrl(origin, 'termination', agreement.reference))
  assert.deepEqual([...url.searchParams.keys()], ['contract', 'request'])
  assert.deepEqual([...handoff.searchParams.keys()], ['flytt'])
  const html = renderToStaticMarkup(await Contracts({}))
  assert.ok(html.includes(url.pathname + url.search.replace('&', '&amp;')))
  const supportPage = await Support({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) })
  const markup = renderToStaticMarkup(supportPage)
  assert.ok(markup.includes('Begär uppsägning'))
  assert.ok(markup.includes('ingen bekräftelse på att avtalet har upphört'))
  assert.ok(markup.includes('Jag vill begära uppsägning av avtalet för anläggningen ovan.'))
  const fields = Object.fromEntries([...markup.matchAll(/<input[^>]* name="([^"]+)"[^>]* value="([^"]*)"/g)].map(([, key, value]) => [key, value]))
  fields.description = markup.match(/<textarea[^>]*>([^<]*)<\/textarea>/)?.[1]
  assert.equal(fields.contract_reference, agreement.reference)
  assert.equal(fields.facility_reference, facility)
  assert.ok(fields.description?.includes('säga upp'))
  delete fields.confirm_contract
  assert.equal((await submitSupportTicket(form(fields))).ok, false)
  assert.equal(state.tickets.length, 1)
  const confirmed = form({ ...fields, confirm_contract: 'yes' })
  const sent = await submitSupportTicket(confirmed)
  assert.equal(sent.ok, true)
  assert.deepEqual(await submitSupportTicket(confirmed), sent)
  const history = parseCustomerRows('support', await body(await cases(app('support'))))
  assert.equal(history.length, 2)
  const existing = renderToStaticMarkup(await Support({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) }))
  assert.ok(existing.includes('Öppna uppsägningsärendet'))
  assert.ok(!existing.includes('name="confirm_contract"'))
  assert.ok(sent.href.includes(history[1].reference))
  assert.equal(history[1].status, 'received')
  assert.ok(history[1].description.includes(agreement.reference))
  assert.ok(history[1].description.includes(facility))
  assert.equal(parseCustomerRows('contracts', await body(await contracts(app('contracts'))))[0].status, 'active')
})

test('saknad anläggning eller avslutat avtal ger inget förifyllt uppsägningsärende', async t => {
  const state = install(t)
  await state.client.auth.signInWithPassword({ email: user.email })
  assert.throws(() => contractWebUrl(origin, 'termination'))
  const load = state.bundle
  const searchParams = Promise.resolve({ contract: contract.contract_reference, request: 'termination' })
  for (const change of [{ sites: [] }, { contracts: [{ ...contract, status: 'ended' }] }]) {
    state.bundle = async identity => ({ ...await load(identity), ...change })
    assert.ok(!renderToStaticMarkup(await Contracts({})).includes('request=termination'))
    assert.ok(!renderToStaticMarkup(await Support({ searchParams })).includes('Skicka begäran'))
  }
  assert.equal(state.tickets.length, 0)
})

test('okänt flyttkvitto visas som väntande och kan läsas om utan att skicka igen', async t => {
  const state = install(t)
  await state.client.auth.signInWithPassword({ email: user.email })
  const date = moveOutDateBounds().max
  let sent = 0
  state.move = async () => { sent++; return { ok: true, data: {} } }
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await moveOut(new Request(origin + '/api/web/customer/move-out', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_operation_id: 'move-out-v2:' + randomUUID(),
        move_out: { facility_reference: facility, requested_move_out_date: date } }),
    }))
    const result = await readCustomerWriteResponse(response)
    assert.equal(result.queued, true)
    assert.equal(result.moveOutReceipt, null)
  }
  assert.equal(sent, 1)
  assert.equal((await body(await moveHistory())).data[0].status, 'pending')
})

test('aktivt uppsägningsflöde visar datum, bekräftar bara efter kundens kryss och visar kvittot från Ops', async t => {
  const state = install(t)
  await state.client.auth.signInWithPassword({email:user.email})
  const calls = []
  state.termination = input => {
    calls.push(input)
    assert.equal(input.contract_reference, contract.contract_reference)
    assert.equal(input.facility_reference, facility)
    if(input.action === 'confirm') assert.equal(input.expected_end_date,'2030-01-15')
    return {data:{status:calls.some(c=>c.action==='confirm')?'confirmed':'available',end_date:'2030-01-15'}}
  }
  const render = async () => renderToStaticMarkup(await Support({searchParams:Promise.resolve({contract:contract.contract_reference,request:'termination'})}))
  const html = await render()
  assert.match(html,/2030-01-15/)
  const fields = Object.fromEntries([...html.matchAll(/<input[^>]* name="([^"]+)"[^>]* value="([^"]*)"/g)].map(([, key, value]) => [key, value]))
  delete fields.confirm_contract
  assert.equal((await submitSupportTicket(form(fields))).ok,false)
  assert.equal(calls.length,1)
  const sent = await submitSupportTicket(form({...fields,confirm_contract:'yes'}))
  assert.equal(sent.ok,true)
  assert.match(await render(),/Uppsägningen är registrerad.*2030-01-15/)
  assert.equal(state.tickets.length,0)
  assert.deepEqual(calls.map(c=>c.action),['preview','confirm','preview'])
  state.termination=()=>({data:{status:'case',case_reference:'support_case_'+'a'.repeat(32)}})
  const existing=await render()
  assert.ok(existing.includes('Öppna uppsägningsärendet'))
  assert.ok(!existing.includes('name="confirm_contract"'))
})
