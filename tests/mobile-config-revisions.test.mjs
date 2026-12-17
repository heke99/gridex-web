import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { defaultMobileConfig, mobileConfigIsActive, parseMobileConfig } from '../packages/mobile-foundation/src/mobileConfig.ts'

const migration = new URL('../supabase/migrations/20261208200624_web_mobile_config.sql', import.meta.url)
const actor = '11111111-1111-4111-8111-111111111111'
const defaultDocument = { features: defaultMobileConfig.features, banner: null }

test('mobile configuration rejects invalid revisions, time ranges, modes and banner destinations', () => {
  const config = { ...defaultMobileConfig, revision: 4, effectiveAt: '2026-12-10T09:00:00+01:00', expiresAt: '2026-12-11T09:00:00+01:00' }
  assert.deepEqual(parseMobileConfig(config), config)
  assert.equal(mobileConfigIsActive(config, Date.parse('2026-12-10T07:59:59Z')), false)
  assert.equal(mobileConfigIsActive(config, Date.parse('2026-12-10T08:00:00Z')), true)
  assert.equal(mobileConfigIsActive(config, Date.parse('2026-12-11T08:00:00Z')), false)
  for (const invalid of [
    { ...config, revision: 3.5 }, { ...config, schemaVersion: 2 }, { ...config, expiresAt: config.effectiveAt },
    { ...config, features: { ...config.features, invoices: 'unknown' } },
    { ...config, banner: { message: 'Test', expiresAt: null, link: 'https://other.invalid' } },
  ]) assert.equal(parseMobileConfig(invalid), null)
})

test('mobile configuration storage keeps previews private and publishes only against the expected revision', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    ${await readFile(migration, 'utf8')}`)
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const result = await db.query(`select has_table_privilege($1, 'public.web_mobile_config_revisions', 'select') as read,
      has_function_privilege($1, 'public.gridex_publish_web_mobile_config(uuid,bigint,uuid)', 'execute') as publish`, [role])
    assert.deepEqual(result.rows[0], { read: role === 'service_role', publish: role === 'service_role' })
  }
  await db.exec('set role service_role')
  const draft = async (base, document, effectiveAt, restoredFrom = null) => (await db.query(`
    insert into public.web_mobile_config_revisions (base_revision, document, effective_at, reason, created_by, restored_from)
    values ($1,$2,$3,'Synthetic verification',$4,$5) returning id`, [base, document, effectiveAt, actor, restoredFrom])).rows[0].id
  const publish = async (id, revision) => (await db.query('select public.gridex_publish_web_mobile_config($1,$2,$3) as revision', [id, revision, actor])).rows[0].revision
  const active = async (time) => (await db.query(`select revision, document, restored_from from public.web_mobile_config_revisions
    where revision is not null and effective_at <= $1 order by revision desc limit 1`, [time])).rows[0]

  const first = await draft(0, defaultDocument, '2026-12-10T08:00:00Z')
  const stale = await draft(0, defaultDocument, '2026-12-10T08:01:00Z')
  assert.equal(await active('2026-12-10T08:02:00Z'), undefined)
  assert.equal(Number(await publish(first, 0)), 1)
  assert.equal(Number(await publish(first, 0)), 1)
  await assert.rejects(() => publish(stale, 0), { code: '40001' })

  const maintenance = { ...defaultDocument, features: { ...defaultDocument.features, consumption: 'maintenance' } }
  const second = await draft(1, maintenance, '2026-12-10T09:00:00Z')
  assert.equal(Number(await publish(second, 1)), 2)
  assert.equal((await active('2026-12-10T08:59:59Z')).document.features.consumption, 'available')
  const scheduled = await active('2026-12-10T09:00:00Z')
  assert.equal(scheduled.document.features.consumption, 'maintenance')
  assert.equal(scheduled.document.features.invoices, 'available')
  assert.equal(scheduled.document.features.support, 'available')

  const restored = await draft(2, defaultDocument, '2026-12-10T09:05:00Z', 1)
  assert.equal(Number(await publish(restored, 2)), 3)
  const result = await active('2026-12-10T09:06:00Z')
  assert.equal(Number(result.restored_from), 1)
  assert.deepEqual(result.document, defaultDocument)
})

test('charging modules require online activation, supported schema and valid unexpired prices',async()=>{
 const {offlineConfig,parseChargingModules}=await import('../packages/mobile-foundation/src/mobileConfig.ts')
 const product={name:'Gridex El',terms:'privat-v7',termsText:'Testvillkor',monthlyOre:166000,expiresAt:'2099-01-01T00:00:00Z'}
 const modules={version:1,planning:true,family:true,product}
 const active=parseMobileConfig({...defaultMobileConfig,charging:'available',chargingModules:modules})
 assert.equal(active.chargingModules.family,true)
 assert.deepEqual(active.chargingModules.product,product)
 assert.deepEqual(offlineConfig(active),defaultMobileConfig)
 assert.equal(parseMobileConfig({...defaultMobileConfig,chargingModules:modules}).chargingModules,undefined)
 assert.equal(parseChargingModules({...modules,version:2},0).planning,false)
 assert.equal(parseChargingModules({...modules,planning:'true'},0).family,false)
 assert.equal(parseChargingModules(modules,Date.parse(product.expiresAt)).product,undefined)
 for(const patch of [{termsText:''},{termsText:'x'.repeat(64001)},{monthlyOre:-1},{monthlyOre:1.5},{name:'<script>'},{terms:'https://example.test'}]){
   assert.equal(parseChargingModules({...modules,product:{...product,...patch}},0).product,undefined)
 }
})

test('published charging pause overrides cached availability without disabling electricity features',()=>{
 for(const chargingPaused of [true,'invalid']){
   const paused=parseMobileConfig({...defaultMobileConfig,charging:'available',chargingPaused})
   assert.equal(paused.chargingPaused,true)
   assert.equal(paused.charging,undefined)
   assert.deepEqual(paused.features,defaultMobileConfig.features)
 }
 assert.equal(parseMobileConfig({...defaultMobileConfig,chargingPaused:false,charging:'available'}).charging,'available')
})
