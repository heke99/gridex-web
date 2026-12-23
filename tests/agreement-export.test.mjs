import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server.js'
import { AGREEMENT_EXPORT_LIMIT } from '../lib/admin/agreementExport.ts'

const timestamp = '2026-11-22T12:00:00+00:00'
const allRows = Array.from({ length: AGREEMENT_EXPORT_LIMIT + 1 }, (_, index) => ({
  id: String(AGREEMENT_EXPORT_LIMIT + 1 - index).padStart(12, '0'),
  created_at: timestamp,
  status: 'signed',
  customer_number: 'Customer',
  agreement_reference: `AG-${index}`,
  email: '"kund"@example.invalid',
  internal_notes: 'x'.repeat(1000),
}))
const headers = 'created_at,status,customer_number,agreement_reference,email'
function load(file, modules = {}) {
  const code = ts.transpileModule(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const compiledModule = { exports: {} }
  if (file !== 'lib/admin/serviceAreas.ts') modules['@/lib/admin/serviceAreas'] ??= load('lib/admin/serviceAreas.ts')
  vm.runInNewContext(code, {
    module: compiledModule, exports: compiledModule.exports, require: key => modules[key],
    process: { env: {} }, URLSearchParams, console: { error() {} },
  })
  return compiledModule.exports
}
const paymentEvents = load('lib/admin/paymentEvents.ts')
function reader(service) {
  return load('lib/admin/agreementReader.ts', {
    './paymentEvents': paymentEvents,
    './agreementExport': { AGREEMENT_EXPORT_LIMIT },
    '@/lib/supabase/service': { supabaseService: service },
  })
}

async function run(records, failPage = 0) {
  let requests = 0
  const audits = []
  const supabase = createClient('https://export-db.invalid', 'synthetic-key', {
    auth: { persistSession: false },
    global: { fetch: async input => {
      requests++
      const url = new URL(input)
      assert.equal(url.pathname, '/rest/v1/contract_agreements')
      assert.equal(url.searchParams.get('select'), `id,${headers}`)
      assert.equal(url.searchParams.get('order'), 'created_at.desc.nullslast,id.desc')
      if (requests === failPage) return Response.json({ message: 'Synthetic database failure' }, { status: 503 })
      const filter = url.searchParams.get('or')
      const eligible = filter ? records.filter(row => {
        const cursor = /id\.lt\.(\d+)\)/.exec(filter)?.[1]
        assert.ok(cursor)
        assert.equal(filter, `(created_at.lt.${timestamp},and(created_at.eq.${timestamp},id.lt.${cursor}),created_at.is.null)`)
        return row.created_at === null || row.id < cursor
      }) : records.filter(row => !url.searchParams.has('created_at') || (row.created_at === null && row.id < url.searchParams.get('id').slice(3)))
      // Model PostgREST configured with a lower maximum than the requested size.
      const limit = Math.min(300, Number(url.searchParams.get('limit')))
      return Response.json(eligible.slice(0, limit).map(row =>
        Object.fromEntries(url.searchParams.get('select').split(',').map(key => [key, row[key]]))))
    } },
  })
  const modules = {
    'next/server': { NextResponse },
    '@/lib/admin/guards': { requireAdminActionAccess: async () => ({ supabase, userId: 'export-test-admin', roles: ['admin'], permissions: ['admin.access'] }) },
    '@/lib/auth/audit': { logPermissionAudit: async event => { audits.push(event) } },
    '@/lib/admin/agreementExport': { AGREEMENT_EXPORT_LIMIT },
    '@/lib/admin/agreementReader': reader(null),
  }
  const route = load('app/api/admin/agreements/export/route.ts', modules)
  return { response: await route.GET(), audits, requests }
}

const empty = await run([])
assert.equal(await empty.response.text(), `${headers}\n`)
assert.equal(empty.response.headers.get('x-export-truncated'), 'false')

const filled = await run(allRows)
assert.equal(filled.response.status, 200)
assert.equal(filled.response.headers.get('x-export-row-limit'), String(AGREEMENT_EXPORT_LIMIT))
assert.equal(filled.response.headers.get('x-export-truncated'), 'true')
const csv = await filled.response.text()
const lines = csv.trimEnd().split('\n')
assert.equal(lines[0], headers)
assert.deepEqual(lines.slice(1).map(line => line.split(',')[3]), allRows.slice(0, AGREEMENT_EXPORT_LIMIT).map(row => `"${row.agreement_reference}"`))
assert.match(lines[1], /"""kund""@example\.invalid"/)
assert.equal(filled.audits[0].metadata.rows, AGREEMENT_EXPORT_LIMIT)
assert.equal(filled.audits[0].metadata.truncated, true)
assert.ok(filled.requests > 10)
const previousShapeBytes = Buffer.byteLength(allRows.slice(0, AGREEMENT_EXPORT_LIMIT)
  .map(row => Object.values(row).map(value => `"${value.replaceAll('"', '""')}"`).join(',')).join('\n'))
assert.ok(Buffer.byteLength(csv) < previousShapeBytes)
console.log(`Synthetic export ${previousShapeBytes} B before and ${Buffer.byteLength(csv)} B after`)

const exact = await run(allRows.slice(0, AGREEMENT_EXPORT_LIMIT))
assert.equal(exact.response.headers.get('x-export-truncated'), 'false')
const nullDates = await run([allRows[0], ...allRows.slice(1, 350).map(row => ({ ...row, created_at: null }))])
assert.equal((await nullDates.response.text()).trimEnd().split('\n').length, 351)
const failed = await run(allRows, 2)
assert.equal(failed.response.status, 500)
assert.match(failed.response.headers.get('content-type'), /application\/json/)
assert.equal(failed.audits.length, 0)

const id = '11111111-1111-4111-8111-111111111111'
const agreement = { ...allRows[0], id, first_name: 'Kajsa', last_name: 'Test',
  contract_pdf_path: id + '.pdf', user_id: '22222222-2222-4222-8222-222222222222' }
function scenario({ roles = ['super_admin'], permissions = ['admin.access','contracts.read'], active = true,
  missing = false, pdf = agreement.contract_pdf_path, legalFailure = false } = {}) {
  const calls = []
  const client = name => createClient('https://agreements.invalid', 'synthetic-key', {
    auth: { persistSession: false },
    global: { fetch: async input => {
      const url = new URL(input)
      const table = url.pathname.split('/').at(-1)
      const params = url.searchParams
      calls.push({ name, table, params })
      if (table === 'user_roles') {
        assert.equal(name, 'session')
        assert.equal(params.get('user_id'), 'eq.synthetic-admin')
        assert.equal(params.get('role'), 'eq.super_admin')
        assert.equal(params.get('is_active'), 'eq.true')
        return Response.json(active ? [{ role: 'super_admin' }] : [])
      }
      if (table === 'legal_acceptances') {
        assert.equal(params.get('agreement_id'), 'eq.' + id)
        assert.equal(params.get('select'), 'id,document_slug,document_version,accepted_at,document_hash')
        return legalFailure ? Response.json({}, {status: 400})
          : Response.json([{ id: 'terms', document_slug: 'elvillkor', document_version: 'v3', accepted_at: timestamp }])
      }
      if (url.pathname === '/storage/v1/object/contract-docs/' + id + '.pdf') {
        return new Response('%PDF-test', { headers: { 'Content-Type': 'application/pdf' } })
      }
      assert.equal(table, 'contract_agreements')
      assert.doesNotMatch(params.get('select'), /\*|token|metadata|personal_number(?:,|$)|idempotency_key|bankid_order_ref/)
      const visible = name === 'service' && !missing && !params.has('or') && params.get('offset') !== '25'
      const row = { ...agreement, contract_pdf_path: pdf }
      return Response.json(visible ? [Object.fromEntries(params.get('select').split(',').map(col => [col, row[col] ?? null]))] : [],
        { headers: { 'Content-Range': visible ? '0-0/1' : '*/0' } })
    } },
  })
  const ctx = { userId: 'synthetic-admin', roles, permissions, supabase: client('session') }
  const api = reader(client('service'))
  const modules = {
    'next/server': { NextResponse },
    '@/lib/admin/guards': { canAccessByRule: load('lib/admin/guards.ts').canAccessByRule, requireAdminActionAccess: async () => ctx },
    '@/lib/auth/requireAdminServer': { requireAdminServer: async () => ({ id: ctx.userId }) },
    '@/lib/admin/getAdminContext': { getAdminContext: async () => ctx },
    '@/lib/admin/agreementReader': api,
    '@/lib/admin/agreementExport': { AGREEMENT_EXPORT_LIMIT },
    '@/lib/auth/audit': { logPermissionAudit: async () => {} },
  }
  return { calls, ctx, api, modules }
}
const exportRoute = 'app/api/admin/agreements/export/route.ts'
const pdfRoute = 'app/api/agreements/[id]/pdf/route.ts'
const pdfParams = { params: Promise.resolve({ id }) }
{
  const { ctx, api, modules, calls } = scenario()
  assert.equal((await api.listAgreements(ctx, '', 1)).total, 1)
  assert.equal(calls[1].params.get('limit'), '25')
  assert.equal(calls[1].params.get('order'), 'created_at.desc.nullslast,id.desc')
  const detail = await api.readAgreement(ctx, id)
  assert.equal(detail.agreement.id, id)
  assert.equal(detail.acceptances[0].document_slug, 'elvillkor')
  const pdf = await load(pdfRoute, modules).GET(null, pdfParams)
  assert.equal(pdf.status, 200)
  assert.equal(await pdf.text(), '%PDF-test')
  assert.match(pdf.headers.get('cache-control'), /no-store/)
  const csv = await load(exportRoute, modules).GET()
  assert.match(await csv.text(), /AG-0/)
  assert.equal(calls.filter(call => call.table === 'user_roles').length, 4)
  assert.ok(calls.filter(call => call.table !== 'user_roles').every(call => call.name === 'service'))
  await api.listAgreements(ctx, 'Kajsa Test', 2)
  assert.equal(calls.at(-1).params.get('offset'), '25')
  assert.equal(calls.at(-1).params.getAll('or').length, 2)
}
for (const options of [{ roles: ['admin'] }, { active: false }, { permissions: ['agreements.read'] }]) {
  const { ctx, api, modules, calls } = scenario(options)
  assert.equal((await api.listAgreements(ctx, '', 1)).total, 0)
  assert.equal(await api.readAgreement(ctx, id), null)
  assert.equal(await api.readAgreementPdf(ctx, id), null)
  assert.equal(await (await load(exportRoute, modules).GET()).text(), headers + '\n')
  assert.ok(calls.every(call => call.name === 'session'))
  assert.ok(calls.every(call => call.table !== 'legal_acceptances'))
}
{
  const { ctx, api, modules, calls } = scenario({ missing: true })
  assert.equal(await api.readAgreement(ctx, 'not-an-id'), null)
  assert.equal(calls.length, 0)
  assert.equal(await api.readAgreement(ctx, id), null)
  assert.equal((await load(pdfRoute, modules).GET(null, pdfParams)).status, 404)
  assert.equal(calls.some(call => call.table === 'legal_acceptances'), false)
}
{
  const { ctx, api, modules, calls } = scenario({ pdf: 'unrelated.pdf', legalFailure: true })
  const detail = await api.readAgreement(ctx, id)
  assert.equal(detail.acceptances, null)
  assert.equal(api.hasLocalPdf(detail.agreement), false)
  assert.equal((await load(pdfRoute, modules).GET(null, pdfParams)).status, 404)
  assert.ok(calls.every(call => !call.table.endsWith('.pdf')))
}
{
  const { modules, calls } = scenario()
  const denied = async () => { throw Error('denied') }
  modules['@/lib/admin/guards'].requireAdminActionAccess = denied
  modules['@/lib/auth/requireAdminServer'].requireAdminServer = denied
  assert.equal((await load(exportRoute, modules).GET()).status, 403)
  assert.equal((await load(pdfRoute, modules).GET(null, pdfParams)).status, 403)
  assert.equal(calls.length, 0)
}
console.log('Agreement list, detail, PDF, CSV and role isolation verified')

// Render the server components with the same guarded reader and fake responses.
const jsxRuntime = await import('react/jsx-runtime')
const { renderToStaticMarkup } = await import('react-dom/server')
function pages({ ctx, modules }) {
  const ui = {
    ...modules,
    'react/jsx-runtime': jsxRuntime,
    'next/link': { default: ({ href, children }) => jsxRuntime.jsx('a', { href, children }) },
    '@/lib/admin/guards': {
      canAccessByRule: load('lib/admin/guards.ts').canAccessByRule,
      requireAdminPageAccess: async () => ctx,
    },
    './format': load('app/admin/agreements/format.ts'),
  }
  ui['../format'] = ui['./format']
  const list = load('app/admin/agreements/page.tsx', ui).default
  const detail = load('app/admin/agreements/[id]/page.tsx', ui).default
  return {
    list: async search => renderToStaticMarkup(await list({ searchParams: Promise.resolve(search) })),
    detail: async () => renderToStaticMarkup(await detail(pdfParams)),
  }
}
{
  const ui = pages(scenario())
  const list = await ui.list({})
  assert.match(list, /Gridex El/)
  assert.match(list, /Kajsa Test/)
  for (const href of ['/admin/contracts', '/api/admin/agreements/export', '/admin/agreements/' + id, '/admin/customers/' + agreement.user_id]) {
    assert.ok(list.includes('href="' + href + '"'))
  }
  assert.match(await ui.list({ q: 'tom träff' }), /Inga elavtal matchade sökningen/)
  const detail = await ui.detail()
  assert.ok(detail.includes('href="/api/agreements/' + id + '/pdf"'))
  assert.match(detail, /elvillkor/)
  const missing = await pages(scenario({ missing: true })).detail()
  assert.match(missing, /Elavtalet hittades inte/)
  assert.doesNotMatch(missing, /\/pdf|Öppna kundkort/)
  const noFile = await pages(scenario({ pdf: null })).detail()
  assert.doesNotMatch(noFile, /\/pdf/)
  assert.match(noFile, /Ingen lokal avtalsfil/)
  const writeOnly = await pages(scenario({ permissions: ['agreements.write'] })).list({})
  assert.doesNotMatch(writeOnly, /\/admin\/contracts|\/agreements\/export/)
}
console.log('Swedish agreement list, detail and action links verified')
