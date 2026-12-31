import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

test('signaturbevis och portaljobb sparas tillsammans exakt en gång', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table ops_webhook_events (id text primary key, event_type text, organization_reference text, signature_valid boolean, payload jsonb, status text);
      create table website_application_submissions (submission_attempt_id uuid primary key, ops_application_number text, ops_application_reference text,
        ops_customer_number text, ops_status_source_updated_at timestamptz, ops_status_snapshot jsonb, status text, signed_at timestamptz,
        signature_snapshot_sha256 text, updated_at timestamptz, user_id uuid, external_customer_id text, offer_reference text);
      create table portal_onboarding_jobs (submission_attempt_id uuid unique, email text not null, payload jsonb not null, status text,
        application_number text, customer_number text, external_customer_id text, auth_user_id uuid, invitation_auth_user_id uuid, next_attempt_at timestamptz);
    `)
    const run = name => db.exec(readFileSync('supabase/migrations/' + name + '.sql','utf8'))
    await run('20261209220000_web_checkout_status_readback')
    await run('20270101100000_signed_checkout_portal')
    const attempt = '11111111-1111-4111-8111-111111111111'
    const signed = { status: 'completed', application_number: 'app1', customer_number: 'c1', contract_status: 'signed',
      stage: 'canonical_data_committed', signed_at: '2026-12-31T12:00:00Z', signature_snapshot_sha256: 'a'.repeat(64),
      checkout: { thank_you_ready: true, page_state: 'success' } }
    const seed = { submissionAttemptId: attempt, email: 'sample@example.invalid', offerReference: 'offer', customerType: 'private' }
    const confirm = async () => (await db.query("select gridex_confirm_checkout_status_readback($1,'app1','2026-12-31T12:00:00Z') as ok", [attempt])).rows[0].ok
    const jobs = async () => (await db.query('select * from portal_onboarding_jobs')).rows
    await db.query("insert into website_application_submissions(submission_attempt_id,ops_application_number,ops_status_source_updated_at,status,external_customer_id,offer_reference,portal_seed) values ($1,'app1','2026-12-31T12:00:00Z','submitting','ext','offer',$2)",[attempt,seed])
    for (const change of [{ status: 'rejected' }, { status: 'processing' }, { contract_status: 'pending' }, { signature_snapshot_sha256: null }, { checkout: {} }, { application_number: 'wrong' }]) {
      await db.query('update website_application_submissions set ops_status_snapshot=$1',[{ ...signed, ...change }])
      assert.equal(await confirm(),false)
      assert.deepEqual(await jobs(),[])
    }
    await db.query('update website_application_submissions set ops_status_snapshot=$1',[signed])
    await db.exec("alter table portal_onboarding_jobs add constraint fail_insert check (false)")
    await assert.rejects(confirm, /fail_insert/)
    assert.equal((await db.query('select status from website_application_submissions')).rows[0].status, 'submitting')
    await db.exec('alter table portal_onboarding_jobs drop constraint fail_insert')
    assert.deepEqual((await Promise.all([confirm(),confirm()])).sort(),[false,true])
    const rows = await jobs()
    assert.equal(rows.length,1)
    assert.equal(rows[0].payload.application.external_customer_id,'ext')
    assert.equal(rows[0].payload.application.customer_number,'c1')
    assert.equal(rows[0].payload.application.contract_status,'signed')
    assert.equal(rows[0].status,'pending')
    assert.equal((await db.query('select portal_seed from website_application_submissions')).rows[0].portal_seed,null)
    await db.query("update website_application_submissions set status='submitting', portal_seed=$1",[seed])
    await db.exec("update portal_onboarding_jobs set external_customer_id='another'")
    await assert.rejects(confirm, /checkout_portal_identity_mismatch/)
    await db.exec("update portal_onboarding_jobs set external_customer_id='ext',status='processing'")
    assert.equal(await confirm(),true)
    assert.equal((await jobs())[0].status,'processing')
    await db.exec("delete from portal_onboarding_jobs; update website_application_submissions set status='submitting'")
    assert.equal(await confirm(),true, 'gammal klient utan underlag')
    assert.deepEqual(await jobs(),[])
    assert.equal((await db.query("select has_function_privilege('authenticated','gridex_confirm_checkout_status_readback(uuid,text,timestamptz)','execute') as allowed")).rows[0].allowed,false)
  } finally { await db.close() }
})
