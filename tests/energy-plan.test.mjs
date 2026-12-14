import test from 'node:test'
import assert from 'node:assert/strict'
import {body,initial,decode,summary} from '../packages/mobile-foundation/src/energyPlan.ts'
const form={...initial,unit:'%',amount:'80',capacity:'72',kw:'7,4',once:'06:15',soc:'25',kind:'monthly',ore:'112,5'}
test('the weekly rule never stores a sample or one-time departure',()=>{
 const weekly=body(form,false)
 assert.equal(weekly.soc,undefined)
 assert.equal(weekly.once,undefined)
 assert.equal(weekly.schedule.kw,7.4)
 assert.equal(weekly.schedule.tariff.ore,112.5)
 assert.equal(body(form,true).soc,25)
 assert.equal(body(form,true).once,'06:15')
 assert.deepEqual(body(decode({account:'a',vehicle:'v',rule:weekly.schedule,version:3},'a','v',false).form,false),weekly)
})
test('input, stale version and mismatched resource',()=>{
 for(const bad of [{days:[]},{departure:'26:10'},{kw:'-1'},{capacity:'NaN'},{soc:'101'},{amount:'0'}])
   assert.throws(()=>body({...form,...bad},true))
 assert.throws(()=>decode({account:'a',vehicle:'v',conflict:true},'a','v',false),/version/)
 assert.throws(()=>decode({account:'a',vehicle:'v',rule:null,version:0},'a','z',false))
})
test('incomplete price is not free energy',()=>{
 const p={deadline:1,ready:1,earliest:1,delivered:1,projected:null,cost:null,missing:0}
 assert.match(summary(p,form).join(' '),/Kostnad saknas/)
})
test('price and cost charts keep negative, missing and zero distinct',async()=>{
 const {chart}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const p={slots:[{from:0,kwh:1,ore:-50,cost:-.5},{from:1,kwh:1,ore:50,cost:.5},{from:2,kwh:0,ore:null,cost:null}]}
 const price=chart(p,'ore')
 assert.equal(price.baseline,50)
 assert.equal(price.points[0].bottom,0)
 assert.equal(price.points[1].bottom,50)
 assert.equal(price.points[2].missing,true)
 assert.equal(chart(p,'cost').points[2].height,0)
 assert.equal(chart(p,'cost').points[2].missing,false)
 assert.equal(chart({...p,slots:p.slots.slice(0,1)},'ore').baseline,100)
})
test('Swedish decimals, small amounts, absent level and strict weekdays',()=>{
 assert.equal(body({...form,soc:'',kw:'0,005'},true).soc,undefined)
 for(const patch of [{days:[1,1]},{days:[8]},{kw:''},{ore:' '},{kind:'spot',area:'SE5'},{kind:'x'}])
  assert.throws(()=>body({...form,...patch},true))
 assert.throws(()=>decode({account:'a',vehicle:'v',needsSoc:true},'a','v',true),/soc/)
 assert.throws(()=>decode({account:'a',vehicle:'v',version:1},'a','v',false))
})
test('T17 server forecast must belong to this rule, client and validity window',async()=>{
 const {publishedForecast}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const forecast={execution:'not_dispatched',scheduleVersion:3,complete:true,createdAt:10,validUntil:20,
  required:1,deadline:30,earliest:20,ready:20,missing:0,delivered:1,cost:0,projected:null,
  slots:[{from:10,to:30,ore:0,cost:0,kwh:1}]}
 const state={account:'a',vehicle:'v',rule:body(form,false).schedule,version:3,deadline:30,forecast}
 assert.equal(publishedForecast(state,'a','v',19).cost,0)
 for(const patch of [{account:'x'},{vehicle:'x'},{version:4},{deadline:31},{rule:null},{forecast:{...forecast,needsSoc:true}}])
  assert.equal(publishedForecast({...state,...patch},'a','v',19),null)
 assert.equal(publishedForecast(state,'a','v',20),null)
})
