import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const purge = '20270104100000_purge_aborted_checkout_portal_seed'
async function setup(db, ordered = false) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table ops_webhook_events (id text primary key, event_type text, organization_reference text, signature_valid boolean, payload jsonb, status text);
    create table website_application_submissions (submission_attempt_id uuid primary key, ops_application_number text, ops_application_reference text,
      ops_customer_number text, ops_result_snapshot jsonb, ops_status text, ops_workflow_state text, ops_supplier_switch_status text,
      last_status_synced_at timestamptz, last_error_code text, contract_status text, status text, signed_at timestamptz,
      signature_snapshot_sha256 text, updated_at timestamptz, user_id uuid, external_customer_id text, offer_reference text);
    create table website_submission_reconciliation_jobs (submission_attempt_id uuid primary key references website_application_submissions,
      payload jsonb not null);
    create table portal_onboarding_jobs (submission_attempt_id uuid unique, email text not null, payload jsonb not null, status text,
      application_number text, customer_number text, external_customer_id text, auth_user_id uuid, invitation_auth_user_id uuid, next_attempt_at timestamptz);
  `)
  const run = name => db.exec(readFileSync('supabase/migrations/' + name + '.sql','utf8'))
  if (ordered) await run('20261122103348_order_website_submission_status')
  else await db.exec('alter table website_application_submissions add column ops_status_source_updated_at timestamptz, add column ops_status_snapshot jsonb')
  await run('20261209220000_web_checkout_status_readback')
  await run('20270101100000_signed_checkout_portal')
  return run
}

test('signaturbevis och portaljobb sparas tillsammans exakt en gång', async () => {
  const db = new PGlite()
  try {
    const run = await setup(db)
    await run(purge)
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

test('avbrutna ansökningar gallras även i kön utan att röra väntande och signerade avtal', async () => {
  const db = new PGlite()
  try {
    const run = await setup(db, true)
    const seed = { email: 'sample@example.invalid' }
    const payload = { status: 'submitting', portalSeed: seed }
    const add = async (app, receipt = {}, status = 'submitting', code = null) => {
      const row = await db.query(`insert into website_application_submissions
        (submission_attempt_id,ops_application_number,status,last_error_code,ops_result_snapshot,portal_seed)
        values (gen_random_uuid(),$1,$2,$3,$4,$5) returning submission_attempt_id`,
      [app,status,code,{ application_number: app, ...receipt },seed])
      await db.query('insert into website_submission_reconciliation_jobs values ($1,$2)', [row.rows[0].submission_attempt_id,payload])
    }
    const check = async (app, keep) => {
      const result = await db.query(`select portal_seed, payload from website_application_submissions
        join website_submission_reconciliation_jobs using (submission_attempt_id) where ops_application_number=$1`,[app])
      assert.deepEqual(result.rows,[{ portal_seed: keep ? seed : null, payload: keep ? payload : {status:'submitting'} }],app)
    }
    const sync = async (time, receipt) => (await db.query(`select gridex_sync_website_submission_status(
      'pending',$1,$2,$3,null,$4,null,$5) as ok`,
    [time,receipt.status,receipt.stage,receipt.contract_status ?? null,{ application_number: 'pending', ...receipt }])).rows[0].ok

    await add('local',{},'failed','idempotent_failed')
    await add('unknown',{},'failed','submission_outcome_unknown')
    await add('rejected',{ status:'rejected' })
    await add('signed',{ status:'rejected', contract_status:'signed', signed_at:'2026-12-30' })
    await add('uncertain',{ status:'failed', automation:{status:'delivery_uncertain'} })
    await add('wrong',{ status:'rejected', application_number:'another' })
    await add('pending',{ status:'accepted', next_step:'waiting_company_approval' })
    await run(purge)
    for (const app of ['local','rejected']) await check(app,false)
    for (const app of ['unknown','signed','uncertain','wrong','pending']) await check(app,true)

    const wait = { status:'accepted',stage:'canonical_data_committed',next_step:'waiting_company_approval' }
    const cancelled = { ...wait, next_step:'contract_cancelled', contract_status:'cancelled' }
    assert.equal(await sync('2026-12-31',wait),true)
    assert.equal(await sync('2026-12-30',cancelled),false)
    await check('pending',true)
    assert.equal(await sync('2027-01-01',cancelled),true)
    await check('pending',false)
    // An older writer cannot restore either copy after cancellation.
    await db.query(`update website_application_submissions set portal_seed=$1,ops_result_snapshot=$2
      where ops_application_number='pending'`,[seed,wait])
    await db.query('update website_submission_reconciliation_jobs set payload=$1',[payload])
    await check('pending',false)
    await check('local',false)
    await check('signed',true)
    await add('late',{ status:'rejected' })
    await check('late',false)
    assert.equal((await db.query("select has_function_privilege('authenticated','gridex_checkout_aborted(website_application_submissions)','execute') as allowed")).rows[0].allowed,false)
  } finally { await db.close() }
})
