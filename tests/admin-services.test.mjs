import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { initialScenario, simulateCharging, timeLabel } from '../lib/admin/chargingSimulation.ts'
import { visibleServiceAreas } from '../lib/admin/serviceAreas.ts'

test('only superadmins with admin access have all four service shortcuts', () => {
  const links = (permissions,roles) => visibleServiceAreas(permissions,roles).map(item => item.href)
  assert.deepEqual(links(['admin.access'],['super_admin']),[
    '/admin/agreements','/admin/billing','/admin/optimering','/admin/white-label',
  ])
  assert.deepEqual(links(['admin.access'],['admin']),['/admin/agreements'])
  assert.deepEqual(links(['agreements.read'],['staff']),['/admin/agreements'])
  assert.deepEqual(links([],['super_admin']),[])
  assert.deepEqual(links(['support_tickets.manage'],['staff']),[])
})

test('admin simulation matches the pinned quarter-hour allocator from charging-subscription',async () => {
  const source = await readFile(new URL('../lib/admin/charge-windows.mjs',import.meta.url))
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'e74952ba5c3730727be614cfbbca65831bb1aa077cf111821657c1afacdc1836')
  if (process.env.CHARGING_FIXTURE_CHECKOUT) {
    assert.deepEqual(source,await readFile(resolve(process.env.CHARGING_FIXTURE_CHECKOUT,'src/charge-windows.mjs')))
  }
})

test('simulation uses energy at the box, accounts for losses and never dispatches commands', () => {
  const {plan,intervals,directCost} = simulateCharging(initialScenario)
  assert.equal(plan.execution,'not_dispatched')
  assert.equal(intervals.length,12)
  assert.equal(plan.slots.length,48)
  assert.equal(plan.projected,80)
  assert.ok(Math.abs(plan.delivered * 0.9 - 33) < 1e-8)
  assert.equal(timeLabel(plan.ready),'05:00')
  assert.equal(Math.round(plan.cost*100),2089)
  assert.equal(Math.round(directCost*100),5823)
  assert.equal(timeLabel(plan.deadline),'07:00')
})

test('direct charging and optimized charging use comparable delivery, even with insufficient time',() => {
  for (const profile of ['flat','night','negative']) {
    for (const kw of ['3,7','7.4','11','22']) {
      for (let hours=1;hours<=12;hours++) {
        const {plan,directCost,intervals} = simulateCharging({...initialScenario,profile,kw,hours:String(hours)})
        assert.ok(plan.cost <= directCost + 1e-8)
        assert.ok(Math.abs(plan.delivered + plan.missing - plan.required)<1e-8)
        assert.ok(Math.abs(plan.cost - intervals.reduce((sum,e)=>sum+e.cost,0))<1e-8)
        assert.equal(plan.ready === null,plan.missing>0)
        if (profile === 'flat') assert.equal(Math.round(plan.cost*100),Math.round(directCost*100))
      }
    }
  }
  const {plan} = simulateCharging({...initialScenario,profile:'negative',soc:'79'})
  assert.ok(plan.cost<0)
  assert.equal(plan.slots.find(s=>s.kwh>0).ore,-12)
})

test('invalid inputs never leave an outdated forecast visible',()=>{
  for (const invalid of [{capacity:''},{soc:'-1'},{target:'101'},{target:'25'},{efficiency:'12'},
    {hours:'23'},{hours:'1.5'},{kw:'0'},{profile:'constructor'},{soc:'NaN'},{capacity:'2e2'}]) {
    const result = simulateCharging({...initialScenario,...invalid})
    assert.ok(result.error)
    assert.equal(result.plan,undefined)
  }
})
