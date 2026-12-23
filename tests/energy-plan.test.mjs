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
 assert.throws(()=>decode({account:'a',vehicle:'v',siteConflict:true},'a','v',false),/siteChanged/)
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
 const shared={...forecast,shared:true,existingOverload:true,ready:null,earliest:null,missing:1,delivered:0,
   slots:[{...forecast.slots[0],kwh:0}]}
 const lines=summary(publishedForecast({...state,forecast:shared},'a','v',19),form).join(' ')
 assert.match(lines,/delad platseffekt/)
 assert.match(lines,/överskrider/)
 assert.match(lines,/Ny klartid är okänd/)
 assert.doesNotMatch(lines,/Tidigast klar|konstant effekt/)
 assert.equal(publishedForecast({...state,forecast:{...forecast,earliest:null}},'a','v',19),null)
})
test('period drilldown uses Stockholm boundaries and distinguishes repeated hours, missing and negative prices',async()=>{
 const {forecastView}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const values=[['2026-10-25T00:30Z',-50],['2026-10-25T01:30Z',0],['2026-10-31T23:00Z',null]]
 const slots=values.map(([date,ore])=>({from:Date.parse(date),to:Date.parse(date)+900000,kwh:2,ore,cost:ore===null?null:ore/50}))
 const view=(period,key)=>forecastView({slots,totals:{'2026-10':{kwh:4,cost:-1},'2026-11':{kwh:2,cost:null}}},period,key,'ore',slots[0].from,{kind:'spot'})
 const october=view('month','2026-10')
 assert.deepEqual(october.keys,['2026-10','2026-11'])
 assert.match(october.caption,/−1 kr/)
 assert.equal(october.slots.length,2)
 assert.notEqual(october.detail(slots[0]).split(' · ')[0],october.detail(slots[1]).split(' · ')[0])
 assert.match(october.selected,/Spotreferens/)
 assert.equal(view('day','2026-11-01').selected,null)
 assert.match(view('month','2026-11').caption,/Ofullständigt/)
 assert.equal(view('all','').slots.length,3)
})
test('closed synthetic report requires a complete binding and separates missing from zero',async()=>{
 const {closedPeriodSummary}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const interval={from:0,measuredWh:0,measurementQuality:'validated',ore:0,priceStatus:'preliminary',measuredEnergyCost:0}
 const report={from:0,to:900000,account:'a',vehicle:'v',synthetic:true,invoiceAmount:null,measuredWh:0,measuredEnergyCost:0,intervals:[interval]}
 const view=patch=>closedPeriodSummary({closedPeriod:{...report,...patch}},'a','v')
 assert.match(view({}).rows[0],/0 Wh · Preliminärt 0 öre/)
 for(const patch of [{account:'b'},{vehicle:'z'},{to:1800000},{synthetic:false},{invoiceAmount:0},
  {intervals:[{...interval,priceStatus:'other'}]},{intervals:[{...interval,measuredWh:null}]}])assert.equal(view(patch),null)
 assert.match(view({}).total,/0 kWh .*preliminärt pris/)
 const reset={...interval,measuredWh:null,measurementQuality:'missing',measurementReason:'reset',measuredEnergyCost:null}
 const missing=view({intervals:[reset],measuredEnergyCost:null})
 assert.match(missing.total,/Mätvärden saknas/)
 assert.doesNotMatch(missing.total,/0 kWh/)
 assert.match(missing.rows[0],/Mätaren återställd/)
 const partial=view({intervals:[reset,{...interval,from:900000}],to:1800000,measuredEnergyCost:null})
 assert.match(partial.total,/Delsumma 0 kWh · mätt i 1 av 2 kvartar/)
 const gap={...interval,ore:null,priceStatus:'missing',measuredEnergyCost:null}
 assert.equal(view({intervals:[gap]}),null)
 assert.match(view({intervals:[gap],measuredEnergyCost:null}).total,/Ofullständigt/)
})
test('V2 groups preserve weekdays, reject conflicts and never extend the V1 rule',async()=>{
 const {groupPayload}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const second={...form,extraDays:[6,7],extraAmount:'87,5',extraEnabled:true,extraDeparture:'09:00'}
 const extra=groupPayload(second)
 assert.equal(extra.amount,87.5)
 assert.deepEqual(body(second,false),body(form,false))
 const data={account:'a',vehicle:'v',version:3,rule:body(form,false).schedule,extra,ruleId:'extra'}
 const response=decode(data,'a','v',false)
 assert.equal(response.nextExtra,true)
 assert.deepEqual(groupPayload(response.form),extra)
 for(const patch of [{days:[5,7]},{days:[]},{days:[6,6]},{amount:101},{enabled:'true'},{departure:'24:00'}])
   assert.throws(()=>decode({...data,extra:{...extra,...patch}},'a','v',false))
})
test('minimum level is bounded by both targets and cannot become a V1 field',async()=>{
 const {groupOptions}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const f={...form,priority:'3',minSoc:'62,5',extraDays:[7],extraDeparture:'08:00',extraEnabled:true,extraAmount:'70'}
 assert.equal(groupOptions(f).minSoc,62.5)
 assert.equal(groupOptions(f).priority,3)
 assert.equal(body(f,false).schedule.minSoc,undefined)
 for(const patch of [{minSoc:'71'},{priority:'4'},{priority:'2.1'},{minSoc:'-1'}])assert.throws(()=>groupOptions({...f,...patch}))
})
test('T20 measured chart retains negative rates, zero energy and gaps separately',async()=>{
 const {closedPeriodSummary}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const rows=[[0,0,0],[2000,-50,-1],[null,20,null],[1000,null,null]].map(([measuredWh,ore,measuredEnergyCost],i)=>({
  from:i*900000,measuredWh,measurementQuality:measuredWh===null?'missing':'validated',
  ore,priceStatus:ore===null?'missing':'corrected',measuredEnergyCost}))
 const period=closedPeriodSummary({closedPeriod:{account:'a',vehicle:'v',synthetic:true,invoiceAmount:null,intervals:rows,
   measuredWh:3000,measuredEnergyCost:null,from:0,to:3600000}},'a','v')
 assert.equal(period.graph('kwh').points[0].missing,false)
 assert.equal(period.graph('ore').points[1].negative,true)
 assert.equal(period.graph('cost').points[1].negative,true)
 assert.equal(period.graph('kwh').points[2].missing,true)
 assert.equal(period.graph('ore').points[3].missing,true)
 assert.match(period.rows[1],/Korrigerat.*Validerat boxvärde/)
})
test('measured period index keeps month coverage explicit and rejects invoice or gap mismatches',async()=>{
 const {closedPeriodSummary}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const from=Date.parse('2025-10-25T22:00Z'),to=from+900000
 const total={from,to,measuredWh:1000,measuredEnergyCost:1,invoiceAmount:null}
 const monthly={...total,month:'2025-10',gaps:0}
 const page=patch=>closedPeriodSummary({closedPeriod:{...total,account:'a',vehicle:'v',synthetic:true,
   history:{monthly:[{...monthly,...patch}],days:['2025-10-26'],sessions:[{from,to}]},
   intervals:[{from,measuredWh:1000,measuredEnergyCost:1,measurementQuality:'validated',ore:100,priceStatus:'final'}]}},'a','v')
 assert.match(page({}).months[0],/2025-10.*endast/)
 assert.match(page({preliminary:true,corrected:true,measuredIntervals:1}).months[0],/preliminärt pris ingår · korrigerat pris ingår/)
 assert.equal(page({measuredIntervals:2}),null)
 assert.deepEqual(page({}).choices.map(x=>x.selection),[{day:'2025-10-26'},{sessionStart:from}])
 for(const bad of [{invoiceAmount:1},{gaps:1},{month:'2025-11'}])assert.equal(page(bad),null)
})

test('T09 T12 history source needs the requested account, car, alias and label',async()=>{
 const {historySources}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const source={id:crypto.randomUUID(),label:'Villa · Box 1'}
 const second={id:crypto.randomUUID(),label:'Lägenhet · Box 2'}
 const r={account:'a',vehicle:'v',historySources:[source,second]}
 assert.deepEqual(historySources(r,'a','v'),[source,second])
 assert.deepEqual(historySources({account:'a',vehicle:'v'},'a','v'),[])
 assert.throws(()=>historySources({...r,closedPeriod:{}},'a','v'))
 const selected={...r,historySource:source.id}
 assert.deepEqual(historySources(selected,'a','v',source),r.historySources)
 for(const patch of [{account:'b'},{vehicle:'x'},{historySource:second.id},{historySource:undefined},
  {historySources:[source,source]},{historySources:[source,{...second,label:source.label}]},
  {historySources:[{...source,label:'Annan'}]},{historySources:undefined}])
  assert.throws(()=>historySources({...selected,...patch},'a','v',source))
})

test('efficiency and minimum charge survive editing independent of overlapping days',async()=>{
 const {fieldError}=await import('../packages/mobile-foundation/src/energyPlan.ts')
 const saved=body({...form,efficiency:'90,123'},false)
 assert.deepEqual(body(decode({account:'a',vehicle:'v',rule:saved.schedule,version:1},'a','v',false).form,false),saved)
 const clash={...form,extraDays:[1],extraAmount:'70',extraEnabled:true,extraDeparture:'09:00',minSoc:'50'}
 assert.equal(fieldError(clash,'minSoc'),'')
 assert.notEqual(fieldError({...clash,minSoc:'71'},'minSoc'),'')
})
test('minute rounding is conservative and a small shortfall is never zero',()=>{
 const deadline=Date.parse('2026-12-14T05:15Z')
 const lines=summary({slots:[],ready:null,earliest:deadline+45000,deadline,missing:0.001,projected:null,delivered:2,cost:null},form)
 assert.match(lines.join(' '),/Tidigast klar .*06:16/)
 assert.match(lines.join(' '),/mindre än 0,01 kWh/)
})

test('summary joins adjacent charging quarters, lists all runs and explains a gap in spot prices',()=>{
 const quarter=900000
 const slots=[1,1,0,1].map((kwh,i)=>({from:i*quarter,to:(i+1)*quarter,kwh,ore:i===2?null:30}))
 const lines=summary({deadline:4*quarter,ready:4*quarter,required:3,delivered:3,projected:null,missing:0,
   complete:false,cost:null,slots},{...form,kw:'4',kind:'spot'})
 const runs=lines.filter(line=>line.startsWith('Laddpass '))
 assert.equal(runs.length,2)
 assert.match(runs[0],/01:00 .*01:30 /)
 assert.match(runs[1],/01:45 .*02:00 /)
 assert.match(lines.join(' '),/kan inte prisoptimeras/)
})

test('constant-power charging runs end when energy is delivered, even in an earlier, partially used quarter',()=>{
 const from=Date.parse('2026-12-01T04:00Z')
 const slot=(i,kwh)=>({from:from+i*900000,to:from+(i+1)*900000,kwh,ore:100,cost:kwh})
 const plan={deadline:from+1800000,required:.5,delivered:.5,projected:null,missing:0,
   complete:true,cost:.5,slots:[slot(0,.5)],ready:from+300000}
 const runs=p=>summary(p,{...form,kw:'6,0'}).filter(line=>line.startsWith('Laddpass '))
 assert.match(runs(plan)[0],/05:00 .*05:05 /)
 assert.match(runs({...plan,ready:from+330000,slots:[{...slot(0,.5),from:from+30000}]})[0],/05:00:30 .*05:05:30 /)
 // A cheaper second quarter is filled first. Charging should pause for ten minutes.
 const split=runs({...plan,required:2,delivered:2,ready:plan.deadline,slots:[slot(0,.5),slot(1,1.5)]})
 assert.equal(split.length,2)
 assert.match(split[0],/05:00 .*05:05 /)
 assert.match(split[1],/05:15 .*05:30 /)
 assert.match(runs({...plan,shared:true,ready:from+900000})[0],/05:00 .*05:15 /)
})
