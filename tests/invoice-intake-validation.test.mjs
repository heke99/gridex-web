import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {test} from 'node:test'
import {importExternalInvoice} from '../lib/integrations/invoices.ts'
import {POST} from '../app/api/integrations/invoices/route.ts'
import {POST as receiveInvoiceEvent} from '../app/webhooks/gridex/route.ts'

function fixture(){
 const mutations=[]
 const client = {
  async rpc(name, args) {
   assert.equal(name, 'gridex_import_invoice')
   mutations.push({ table: 'customer_invoices', value: JSON.parse(JSON.stringify(args.p_fields)) })
   return { data: { invoiceId: '22222222-2222-4222-8222-222222222222', status: 'issued' }, error: null }
  },
 }

 return {client,mutations}
}
const payload={providerKey:'synthetic',externalInvoiceRef:'test-only',customer:{userId:'11111111-1111-4111-8111-111111111111'},totalAmount:123.45}
test('invalid invoice dates cannot partially update the customer before rejecting the invoice',async()=>{
 for(const field of ['issuedAt','dueAt','invoicePeriodStart','invoicePeriodEnd','paidAt'])for(const value of ['not-a-date','2026-02-30','2026-02-30T10:00:00Z',42,{},[]]){
  const f=fixture();await assert.rejects(importExternalInvoice(f.client,{...payload,[field]:value}),e=>e.status===400)
  assert.deepEqual(f.mutations,[],field+' must be validated before all writes')
 }
})
test('non-finite or malformed supplied amounts cannot become zero-valued invoices',async()=>{
 for(const field of ['totalAmount','vatAmount'])for(const value of ['not-money','0x64','1 2','1e2','1,234',1.001,1_000_000_000_000,Number.NaN,Number.POSITIVE_INFINITY,{},[]]){
  const f=fixture();await assert.rejects(importExternalInvoice(f.client,{...payload,[field]:value}),e=>e.status===400)
  assert.deepEqual(f.mutations,[])
 }
})
test('null, array and malformed nested invoice objects fail before any mutation',async()=>{
 for(const value of [null,[],{...payload,customer:'wrong'},{...payload,contract:[]}]){
  const f=fixture();await assert.rejects(importExternalInvoice(f.client,value),e=>e.status===400)
  assert.deepEqual(f.mutations,[])
 }
})
test('valid zero, credit values and existing localized amounts retain their financial meaning',async()=>{
 for(const [value,expected] of [[0,0],[-123.45,-123.45],['1 234,56',1234.56],['1\u202f234.56',1234.56],['-999999999999.99',-999999999999.99]]){
  const f=fixture();const result=await importExternalInvoice(f.client,{...payload,totalAmount:value})
  assert.equal(result.status,'issued');assert.equal(f.mutations.find(x=>x.table==='customer_invoices').value.total_amount,expected)
 }
})
test('valid leap days and invoice calendar dates remain canonical',async()=>{
 const f=fixture();await importExternalInvoice(f.client,{...payload,issuedAt:'2028-02-29',invoicePeriodStart:'2026-10-20T00:00:00+02:00'})
 const stored=f.mutations.find(x=>x.table==='customer_invoices').value
 assert.equal(stored.issued_at,'2028-02-29T00:00:00.000Z');assert.equal(stored.invoice_period_start,'2026-10-20')
})
test('actual invoice route authenticates first and bounds malformed or oversized input before persistence',async()=>{
 const original=process.env.GRIDEX_INTEGRATION_API_KEY;process.env.GRIDEX_INTEGRATION_API_KEY='synthetic-regression-only'
 const f=fixture();globalThis.__invoiceRoute=f
 const request=(value,headers={})=>new Request('https://gridex.se/api/integrations/invoices',{method:'POST',headers:{Authorization:'Bearer synthetic-regression-only','Content-Type':'application/json',...headers},body:typeof value==='string'?value:JSON.stringify(value)})
 try{
  assert.equal((await POST(request({}, {Authorization:''}))).status,401)
  assert.equal((await POST(request('{'))).status,400)
  assert.equal((await POST(request(null))).status,400)
  assert.equal((await POST(request(payload,{'Content-Type':'text/plain'}))).status,415)
  assert.equal((await POST(request(payload,{'Content-Length':String(256*1024+1)}))).status,413)
  assert.equal((await POST(request({...payload,issuedAt:'2026-02-30'}))).status,400)
  assert.deepEqual(f.mutations,[])
  const accepted=await POST(request({...payload,totalAmount:0}))
  assert.equal(accepted.status,200);assert.equal((await accepted.json()).ok,true)
  assert.equal(f.mutations.find(x=>x.table==='customer_invoices').value.total_amount,0)
 }finally{if(original===undefined)delete process.env.GRIDEX_INTEGRATION_API_KEY;else process.env.GRIDEX_INTEGRATION_API_KEY=original;delete globalThis.__invoiceRoute}
})

for (const variant of ['canonical', 'compact']) test(`invoice import and signed webhooks preserve ownership, receipts and ordered settlement state (${variant})`, async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const { readFile } = await import('node:fs/promises')
  const db = new PGlite()
  try {
    const readMigration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')
    const originalSchema = await readMigration('20260306_customer_portal_enterprise')
    const migration = await readMigration('20261119195601_atomic_invoice_import')
    const ordering = await readMigration('20261208202039_web_receipt_ordering')
    const baselineEvents = await readMigration('20260612_website_ops_webhooks_notifications')
    const eventsMetadata = await readMigration('20260722230000_ops_publication_state_20260722_1')
    let webhook = await readMigration('20260819194500_ops_domain_webhook_organization_reference')
    if (variant === 'compact') {
      const fixture = await readFile(new URL('./fixtures/compact-domain-event-v2.sql', import.meta.url), 'utf8')
      const parts = webhook.split('$$')
      const tokens = sql => sql.match(/'(?:''|[^'])*'|[a-zA-Z0-9_]+|[^\s]/g)
      assert.deepEqual(tokens(fixture), tokens(parts[1]))
      parts[1] = '\n' + fixture
      webhook = parts.join('$$')
    }
    const projection = await readMigration('20261208204550_web_invoice_event_projection')
    const availability = await readMigration('20261209201000_web_invoice_availability_notice')
    const ddl = table => originalSchema.match(new RegExp(`create table if not exists public\\.${table} \\(\\n[\\s\\S]+?\\n\\);`))[0]
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
      create table public.external_system_connections (id uuid primary key);
      create table public.customer_contract_portal_links (
        id uuid primary key, user_id uuid, billing_contract_ref text, contract_external_ref text,
        created_at timestamptz default now()
      );
      create type public.gridex_sync_status as enum ('queued', 'success', 'dead_letter');
      ${ddl('customer_profiles')}
      ${ddl('integration_sync_jobs')}
      ${ddl('customer_invoices')}
      ${ddl('customer_notifications')}
      ${baselineEvents.slice(0, baselineEvents.indexOf('-- Customer notifications are still customer-owned'))}
      ${eventsMetadata.slice(0, eventsMetadata.indexOf('create table if not exists public.ops_publication_state'))}
      ${await readMigration('20260617_ops_api_webhook_contract_hardening')}
      ${await readMigration('20260728132000_portal_projection_metadata')}
      alter table public.customer_profiles add column customer_number text, add column external_customer_id text, add column portal_identity_id text;
      alter table public.ops_webhook_events add column organization_reference text, add column related_entity_type text,
        add column related_entity_id text, add column handling_note text, add column last_attempt_at timestamptz,
        add column next_attempt_at timestamptz, add column dead_letter_at timestamptz,
        add column attempt_count integer not null default 0, add column max_attempts integer not null default 5;
      alter table public.customer_notifications add column identity_resolution_status text not null default 'resolved',
        add column identity_resolution_error text, add column identity_resolution_attempt_count integer not null default 0,
        add column identity_resolution_last_attempt_at timestamptz;
      ${webhook}
      ${migration}
      create table public.website_submission_reconciliation_jobs (
        submission_attempt_id uuid primary key, status text, payload jsonb, last_error text, next_attempt_at timestamptz,
        updated_at timestamptz, locked_at timestamptz, completed_at timestamptz, attempt_count integer default 0
      );
      ${ordering}
      ${await readMigration('20261208204000_web_invoice_webhook_format')}
      ${projection}
      ${availability}
    `)
    const userA = payload.customer.userId
    const userB = '22222222-2222-4222-8222-222222222222'
    await db.query('insert into auth.users values ($1), ($2)', [userA, userB])
    await db.query(`
      insert into public.customer_profiles (user_id, billing_customer_ref, first_name)
      values ($1, 'test-a', 'Initial'), ($2, 'test-b', 'Other')
    `, [userA, userB])
    const permissions = await db.query(`
      select has_function_privilege('anon', 'public.gridex_import_invoice(text,text,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE') as anon,
             has_function_privilege('authenticated', 'public.gridex_import_invoice(text,text,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE') as authenticated,
             has_function_privilege('service_role', 'public.gridex_import_invoice(text,text,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE') as service
    `)
    assert.deepEqual(permissions.rows[0], { anon: false, authenticated: false, service: true })
    const client = {
      async rpc(_name, args) {
        const { rows } = await db.query(
          'select public.gridex_import_invoice($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb) as result',
          [args.p_provider, args.p_reference, args.p_customer, args.p_contract, args.p_fields, args.p_payload],
        )
        return { data: rows[0].result, error: null }
      },
    }
    const partial = { ...payload, totalAmount: undefined }
    await assert.rejects(importExternalInvoice(client, partial), { code: 'P0400' })

    const originalPayload = {
      ...payload, status: 'paid', paidAt: '2026-11-18', pdfStoragePath: 'test.pdf', lineItems: [{ description: 'synthetic' }],
    }
    const original = await importExternalInvoice(client, originalPayload)
    const changedPayload = { ...partial, invoiceNumber: 'NEW' }
    const [updated, repeated] = await Promise.all([
      importExternalInvoice(client, changedPayload),
      importExternalInvoice(client, changedPayload),
    ])
    assert.deepEqual(repeated, updated)
    assert.equal((await db.query('select count(*)::int as count from public.integration_sync_jobs')).rows[0].count, 2)
    assert.equal(updated.invoiceId, original.invoiceId)
    const saved = async () => (await db.query(`
      select user_id, status, pdf_storage_path, paid_at, line_items, invoice_number
      from public.customer_invoices
    `)).rows[0]
    const before = await saved()
    assert.equal(before.user_id, userA)
    assert.equal(before.status, 'paid')
    assert.equal(before.pdf_storage_path, 'test.pdf')
    assert.equal(before.paid_at.toISOString().slice(0, 10), '2026-11-18')
    assert.deepEqual(before.line_items, [{ description: 'synthetic' }])
    assert.equal(before.invoice_number, 'NEW')
    const replay = await importExternalInvoice(client, originalPayload)
    assert.equal(replay.syncJobId, original.syncJobId)
    assert.deepEqual(await saved(), before)
    assert.equal((await db.query('select count(*)::int as count from public.integration_sync_jobs')).rows[0].count, 2)

    for (const status of ['processing', 'completed']) {
      await db.exec('delete from public.website_submission_reconciliation_jobs')
      await db.query('select public.gridex_enqueue_website_reconciliation_v1($1,$2,$3)', [userA, { status: 'submitting' }, 'first'])
      await db.query('update public.website_submission_reconciliation_jobs set status = $1, attempt_count = 1', [status])
      await db.query('select public.gridex_enqueue_website_reconciliation_v1($1,$2,$3)', [userA, { status: 'accepted' }, 'confirmed'])
      const job = (await db.query('select status, payload, attempt_count from public.website_submission_reconciliation_jobs')).rows[0]
      assert.deepEqual(job, { status: 'pending', payload: { status: 'accepted' }, attempt_count: 0 })
    }

    await assert.rejects(importExternalInvoice(client, { ...partial, customer: { userId: userB } }), { code: 'P0409' })
    await assert.rejects(importExternalInvoice(client, {
      ...partial, customer: { userId: userA, billingCustomerRef: 'test-b' },
    }), { code: 'P0409' })
    assert.deepEqual(await saved(), before)

    await db.exec(`alter table public.integration_sync_jobs add constraint synthetic_sync_failure check (payload->>'invoiceNumber' <> 'fail')`)
    await assert.rejects(importExternalInvoice(client, {
      ...partial, invoiceNumber: 'fail', customer: { userId: userA, firstName: 'Changed' },
    }), { code: '23514' })
    assert.deepEqual(await saved(), before)
    const profile = await db.query('select first_name from public.customer_profiles where user_id = $1', [userA])
    assert.equal(profile.rows[0].first_name, 'Initial')

    await importExternalInvoice(client, { ...partial, pdfStoragePath: null })
    assert.equal((await saved()).pdf_storage_path, null)

    await db.query("update public.customer_profiles set phone = '0700001000', email = 'verified@example.invalid' where user_id = $1", [userA])
    const oldSecret = process.env.GRIDEX_WEBHOOK_SIGNING_SECRET
    process.env.GRIDEX_WEBHOOK_SIGNING_SECRET = 'fixture-invoice-signing-secret-for-tests'
    globalThis.__invoiceRoute = { client: { async rpc(name, args) {
      assert.equal(name, 'apply_ops_domain_event_v2')
      const { rows } = await db.query(`select * from public.apply_ops_domain_event_v2(${Object.keys(args).map((_, index) => `$${index + 1}`).join(',')})`, Object.values(args))
      return { data: rows, error: null }
    } } }
    async function signedEvent(id, eventType, occurredAt, reference = 'awaiting-import', customer = { customer_id: 'test-a' }) {
      const body = JSON.stringify({ event_id: id, event_type: eventType, occurred_at: occurredAt,
        organization_reference: 'organization_synthetic_invoice_0001', ...customer, data: { invoice_reference: reference } })
      const timestamp = String(Math.floor(Date.now() / 1000))
      const signature = createHmac('sha256', process.env.GRIDEX_WEBHOOK_SIGNING_SECRET).update(`${timestamp}.${body}`).digest('hex')
      const response = await receiveInvoiceEvent(new Request('https://gridex.invalid/webhooks/gridex', { method: 'POST', body,
        headers: { 'x-gridex-event-id': id, 'x-gridex-event-type': eventType, 'x-gridex-delivery-id': `delivery-${id}`,
          'x-gridex-timestamp': timestamp, 'x-gridex-signature': signature } }))
      return { status: response.status, receipt: await response.json() }
    }
    const invoice = async reference => (await db.query('select user_id, status, ops_invoice_event_id, paid_at from public.customer_invoices where external_invoice_ref = $1', [reference])).rows[0]
    const notices = async () => (await db.query('select user_id, ops_event_id from public.customer_notifications order by ops_event_id')).rows
    try {
      const paid = () => signedEvent('evt-paid', 'invoice.paid', '2026-12-04T00:00:00Z')
      const firstReception = await paid()
      assert.equal(firstReception.status, 202)
      assert.equal(firstReception.receipt.projection_status, 'waiting_for_invoice')
      assert.equal(await invoice('awaiting-import'), undefined)
      assert.deepEqual(await notices(), [])
      const duplicate = await paid()
      assert.equal(duplicate.status, 202)
      assert.equal(duplicate.receipt.result, 'duplicate')
      assert.equal(duplicate.receipt.projection_status, 'waiting_for_invoice')
      assert.equal((await signedEvent('evt-cross-account', 'invoice.disputed', '2026-12-06T00:00:00Z', 'awaiting-import', { customer_id: 'test-b' })).status, 202)
      assert.equal((await signedEvent('evt-email-only', 'invoice.disputed', '2026-12-05T00:00:00Z', 'awaiting-import', { customer_email: 'verified@example.invalid' })).receipt.projection_status, 'unresolved_customer')
      await db.exec(`alter table public.integration_sync_jobs add constraint fail_invoice_after_projection check (entity_id <> 'awaiting-import') not valid`)
      const inbound = { ...payload, externalInvoiceRef: 'awaiting-import', customer: { userId: userA, firstName: 'Old name', phone: '0800002000' }, status: 'issued' }
      await assert.rejects(importExternalInvoice(client, inbound), { code: '23514' })
      assert.equal((await paid()).receipt.projection_status, 'waiting_for_invoice')
      assert.deepEqual(await notices(), [])
      await db.exec('alter table public.integration_sync_jobs drop constraint fail_invoice_after_projection')
      assert.equal((await importExternalInvoice(client, inbound)).status, 'paid')
      assert.equal((await invoice('awaiting-import')).paid_at.toISOString(), '2026-12-04T00:00:00.000Z')
      assert.deepEqual(await notices(), [{ user_id: userA, ops_event_id: 'evt-paid' }])
      assert.equal((await paid()).receipt.projection_status, 'applied')
      assert.deepEqual((await db.query('select first_name, phone from public.customer_profiles where user_id = $1', [userA])).rows[0],
        { first_name: 'Initial', phone: '0700001000' })

      assert.equal((await signedEvent('evt-older', 'invoice.disputed', '2026-12-01T00:00:00Z')).receipt.projection_status, 'superseded')
      assert.equal((await signedEvent('evt-tied', 'invoice.disputed', '2026-12-04T00:00:00Z')).receipt.projection_status, 'ordering_conflict')
      assert.equal((await invoice('awaiting-import')).status, 'paid')
      assert.equal((await signedEvent('evt-newer', 'invoice.disputed', '2026-12-08T00:00:00Z')).receipt.projection_status, 'applied')
      assert.equal((await importExternalInvoice(client, { ...inbound, status: 'issued', paidAt: null, invoiceNumber: 'document-update' })).status, 'disputed')
      assert.equal((await invoice('awaiting-import')).ops_invoice_event_id, 'evt-newer')
      assert.equal((await invoice('awaiting-import')).user_id, userA)
      assert.deepEqual((await notices()).map(row => row.ops_event_id), ['evt-newer', 'evt-paid'])

      await importExternalInvoice(client, { ...payload, externalInvoiceRef: 'recoverable' })
      await db.exec(`alter table public.customer_invoices add constraint fail_next_projection check (external_invoice_ref <> 'recoverable' or status = 'issued') not valid`)
      const retry = () => signedEvent('evt-retry', 'invoice.paid', '2026-12-08T00:00:00Z', 'recoverable')
      assert.equal((await retry()).receipt.processing_status, 'retryable_failure')
      const retryDuplicate = await retry()
      assert.equal(retryDuplicate.status, 202)
      assert.equal(retryDuplicate.receipt.result, 'duplicate')
      assert.equal(retryDuplicate.receipt.processing_status, 'retryable_failure')
      await db.exec(`alter table public.customer_invoices drop constraint fail_next_projection; update public.ops_webhook_events set next_attempt_at = now() where event_id = 'evt-retry'`)
      assert.equal((await retry()).receipt.projection_status, 'applied')

      const at = '2026-12-08T10:00:00Z'
      const sent = () => signedEvent('evt-available', 'invoice.sent', at, 'available-invoice')
      const waiting = await sent()
      assert.equal(waiting.status, 202)
      assert.equal(waiting.receipt.projection_status, 'waiting_for_invoice')
      const lateCreate = await signedEvent('evt-late-created', 'invoice.created', '2026-12-07T00:00:00Z', 'available-invoice')
      assert.equal(lateCreate.receipt.notification_created, false)
      assert.equal((await sent()).receipt.result, 'duplicate')
      const owned = { ...payload, externalInvoiceRef: 'available-invoice', status: 'draft' }
      await importExternalInvoice(client, owned)
      assert.equal((await sent()).receipt.projection_status, 'waiting_for_invoice')
      await importExternalInvoice(client, { ...owned, status: 'issued' })
      const confirmed = await sent()
      assert.equal(confirmed.receipt.projection_status, 'applied')
      assert.equal(confirmed.receipt.notification_created, true)
      assert.equal((await invoice('available-invoice')).ops_invoice_event_id, null)
      const resent = await signedEvent('evt-resent', 'invoice.sent', '2026-12-09T10:00:00Z', 'available-invoice')
      assert.equal(resent.receipt.projection_status, 'superseded')
      assert.equal(resent.receipt.notification_created, false)
      const unmatched = await signedEvent('evt-wrong-owner', 'invoice.sent', at, 'available-invoice', { customer_id: 'test-b' })
      assert.equal(unmatched.receipt.projection_status, 'waiting_for_invoice')
      assert.equal(unmatched.receipt.notification_created, false)

      await importExternalInvoice(client, { ...owned, providerKey: 'synthetic-other', customer: { userId: userB }, status: 'issued' })
      const secondCustomer = await signedEvent('evt-wrong-owner', 'invoice.sent', at, 'available-invoice', { customer_id: 'test-b' })
      assert.equal(secondCustomer.receipt.projection_status, 'applied')
      const earlierCreate = await signedEvent('evt-other-created', 'invoice.created', at, 'second-invoice')
      assert.equal(earlierCreate.receipt.notification_created, false)
      await importExternalInvoice(client, { ...owned, externalInvoiceRef: 'second-invoice', status: 'sent' })
      const another = await signedEvent('evt-second-invoice', 'invoice.sent', at, 'second-invoice')
      assert.equal(another.receipt.notification_created, true)
      const emailOnly = await signedEvent('evt-available-email-only', 'invoice.sent', at, 'second-invoice', { customer_email: 'verified@example.invalid' })
      assert.equal(emailOnly.receipt.projection_status, 'unresolved_customer')

      await importExternalInvoice(client, { ...owned, externalInvoiceRef: 'historical-invoice', status: 'issued' })
      await signedEvent('evt-historical-created', 'invoice.created', at, 'historical-invoice')
      await db.query(`insert into public.customer_notifications (user_id,title,body,related_entity_type,related_entity_id,ops_event_id)
        values ($1,'Historisk faktura','Syntetiskt tidigare utskick','invoice','historical-invoice','evt-historical-created')`, [userA])
      const oldNotice = await signedEvent('evt-historical-sent', 'invoice.sent', at, 'historical-invoice')
      assert.equal(oldNotice.receipt.projection_status, 'superseded')

      const ownerChanged = () => signedEvent('evt-owner-changed', 'invoice.sent', at, 'ownership-changed')
      assert.equal((await ownerChanged()).receipt.projection_status, 'waiting_for_invoice')
      await db.query(`update public.customer_profiles set billing_customer_ref = 'updated-a' where user_id = $1`, [userA])
      await db.query(`update public.customer_profiles set billing_customer_ref = 'test-a' where user_id = $1`, [userB])
      await importExternalInvoice(client, { ...owned, externalInvoiceRef: 'ownership-changed', status: 'issued' })
      assert.equal((await ownerChanged()).receipt.projection_status, 'unresolved_customer')

      assert.deepEqual((await db.query(`select user_id,invoice_reference,source_event_id from public.web_invoice_availability_notices order by source_event_id`)).rows, [
        { user_id: userA, invoice_reference: 'available-invoice', source_event_id: 'evt-available' },
        { user_id: userA, invoice_reference: 'second-invoice', source_event_id: 'evt-second-invoice' },
        { user_id: userB, invoice_reference: 'available-invoice', source_event_id: 'evt-wrong-owner' },
      ])
      assert.deepEqual((await db.query(`select event_id,notification_created from public.ops_webhook_events
        where event_id in ('evt-available','evt-late-created','evt-resent') order by event_id`)).rows, [
        { event_id: 'evt-available', notification_created: true },
        { event_id: 'evt-late-created', notification_created: false },
        { event_id: 'evt-resent', notification_created: false },
      ])
    } finally {
      delete globalThis.__invoiceRoute
      if (oldSecret === undefined) delete process.env.GRIDEX_WEBHOOK_SIGNING_SECRET
      else process.env.GRIDEX_WEBHOOK_SIGNING_SECRET = oldSecret
    }
  } finally {
    await db.close()
  }
})
