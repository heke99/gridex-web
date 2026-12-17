import test from 'node:test'
import assert from 'node:assert/strict'
import React from '../apps/mobile/node_modules/react/index.js'
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js'
import {gridexBrand} from '../apps/mobile/brands/gridex.mjs'
import {EnergyEditor,FamilySharing} from '../apps/mobile/src/EnergyEditor.tsx'
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act}=Renderer
const rule={days:[1],departure:'07:00',kw:8,goal:{amount:4.5,unit:'kWh'},tariff:{kind:'fixed',ore:112}}
test('T02 T03 late load is ignored, conflicts keep draft and network failure cannot show saved',async()=>{
 let resolve,signal,view,phase='read'
 const call=async({account,vehicle,action},abort)=>{
  if(account==='old'){signal=abort;return new Promise(done=>{resolve=done})}
  if(action==='save'){
   if(phase==='conflict')return {account,vehicle,conflict:true}
   throw Error('offline')
  }
  return {account,vehicle,rule:phase==='conflict'?null:rule,version:phase==='conflict'?2:1,exception:null}
 }
 const panel=account=>React.createElement(EnergyEditor,{key:account,account,call,theme:gridexBrand.theme,cars:[{id:'v',plate:account}]})
 const tap=label=>act(async()=>view.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const text=()=>JSON.stringify(view.toJSON())
 await act(async()=>{view=Renderer.create(panel('old'))})
 await tap('old');await tap('Hämta schema')
 await act(async()=>view.update(panel('new')))
 assert.ok(signal.aborted)
 await tap('new')
 await act(async()=>resolve({account:'old',vehicle:'v',rule,version:1}))
 assert.doesNotMatch(text(),/Spara veckoschema|112/)
 await tap('Hämta schema')
 const amount=()=>view.root.findAllByType('TextInput').find(x=>x.props.accessibilityLabel==='Mål (kWh)')
 await act(async()=>amount().props.onChangeText('8,1'))
 phase='conflict'
 await tap('Spara veckoschema')
 assert.match(text(),/Konflikt/);assert.doesNotMatch(text(),/Spara veckoschema/)
 assert.equal(amount().props.value,'8,1')
 await tap('Behåll mina värden')
 phase='offline';await tap('Spara veckoschema')
 assert.doesNotMatch(text(),/sparades/);assert.match(text(),/inte tillgänglig/)
 await act(async()=>view.unmount())
})
test('T03 T16 independent advice discards other sites on reload and rejects a late response',async()=>{
 const {IndependentBatteryEditor}=await import('../apps/mobile/src/EnergyEditor.tsx')
 const first={account:crypto.randomUUID(),label:'Villa'}
 const second={account:crypto.randomUUID(),label:'Stuga'}
 const requests=[]
 const call=async(input,signal)=>{
   assert.deepEqual(input,{apiVersion:2,action:'batterySites'})
   return new Promise(resolve=>requests.push({signal,resolve}))
 }
 let view
 await act(async()=>{view=Renderer.create(React.createElement(IndependentBatteryEditor,{theme:gridexBrand.theme,call}))})
 const tap=label=>act(async()=>view.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const text=()=>JSON.stringify(view.toJSON())
 const fetchSites='Hämta batteriplatser utan laddabonnemang'
 await tap(fetchSites)
 await tap(fetchSites)
 assert.equal(requests[0].signal.aborted,true)
 await act(async()=>requests[1].resolve({sites:[second]}))
 await act(async()=>requests[0].resolve({sites:[first]}))
 assert.doesNotMatch(text(),/Villa/)
 await tap('Stuga')
 assert.match(text(),/Batteri och sol/)
 await tap(fetchSites)
 assert.doesNotMatch(text(),/Stuga|Batteri och sol/)
 await act(async()=>requests[2].resolve({sites:[]}))
 assert.match(text(),/Ingen plats/)
 await act(async()=>view.unmount())
})

test('T03 T16 a shared departure never mounts an editor, expires and clears on account change or refusal',async()=>{
 let view,reply,signal,done
 const call=async(input,abort)=>{
   assert.deepEqual(input,{account:'a',vehicle:'v',apiVersion:2,action:'nextDeparture'})
   signal=abort
   if(reply==='late')return new Promise(resolve=>{done=resolve})
   return reply
 }
 const panel=account=>React.createElement(EnergyEditor,{account,call,nextOnly:true,theme:gridexBrand.theme,cars:[{id:'v',plate:account}]})
 const tap=()=>act(async()=>view.root.findByType('Pressable').props.onPress())
 const text=()=>JSON.stringify(view.toJSON())
 await act(async()=>{view=Renderer.create(panel('a'))})
 assert.equal(view.root.findAllByType('TextInput').length,0)
 const good=()=>({account:'a',vehicle:'v',permissions:['energy.read'],deadline:Date.now()+120000,validUntil:Date.now()+60000})
 reply=good();await tap();assert.match(text(),/uppgiften gäller/)
 for(const patch of [{account:'b'},{vehicle:'x'},{permissions:['energy.plan']},{validUntil:0}]){
   reply={...good(),...patch};await tap();assert.match(text(),/Ingen delad/);assert.doesNotMatch(text(),/uppgiften gäller/)
 }
 reply={...good(),validUntil:Date.now()+30};await tap()
 await act(async()=>new Promise(resolve=>setTimeout(resolve,45)))
 assert.doesNotMatch(text(),/uppgiften gäller/)
 reply='late'
 await act(async()=>{void view.root.findByType('Pressable').props.onPress()})
 await act(async()=>view.update(panel('b')))
 assert.equal(signal.aborted,true)
 await act(async()=>done(good()))
 assert.doesNotMatch(text(),/uppgiften gäller|Spara|Laddmål/)
 await act(async()=>view.unmount())
})

test('T03 T16 removing the selected car clears the editor even if the assignment returns',async()=>{
 let view,resolve,signal
 const calls=[]
 const call=async(input,abort)=>{
   calls.push(input)
   signal=abort
   return new Promise(done=>{resolve=done})
 }
 const render=(ids,account='a',nextOnly=false)=>React.createElement(EnergyEditor,{
   account,nextOnly,theme:gridexBrand.theme,call,cars:ids.map(id=>({id,plate:id}))})
 const tap=label=>act(async()=>view.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const editor=()=>view.root.findAllByType('TextInput').length>0
 await act(async()=>{view=Renderer.create(render(['A','B']))})
 assert.equal(editor(),false)
 await tap('B')
 await tap('Hämta schema')
 await act(async()=>view.update(render(['B','A'])))
 assert.equal(signal.aborted,false)
 assert.equal(calls[0].vehicle,'B')
 await act(async()=>view.update(render(['A'])))
 assert.ok(signal.aborted)
 assert.equal(editor(),false)
 await act(async()=>view.update(render(['A','B'])))
 await act(async()=>resolve({account:'a',vehicle:'B',rule,version:1}))
 assert.equal(editor(),false)
 await tap('A')
 await act(async()=>view.update(render(['A'],'other')))
 assert.equal(editor(),false)
 await tap('A')
 await act(async()=>view.update(render(['A'],'other',true)))
 await act(async()=>view.update(render(['A'],'other')))
 assert.equal(editor(),false)
 assert.equal(calls.length,1)
 await act(async()=>view.unmount())
})

test('T14 T15 manual battery phase profile is explicit, clears results and requires a matching response',async()=>{
 const {BatteryEditor}=await import('../apps/mobile/src/EnergyEditor.tsx')
 const account=crypto.randomUUID(),requests=[]
 let v,reply={}
 const call=async input=>{
   requests.push(input)
   return {account,execution:'not_dispatched',kw:-2,gridKw:4,stored:9.444,reservePercent:45,belowReserve:false,...reply}
 }
 await act(async()=>{v=Renderer.create(React.createElement(BatteryEditor,{account,theme:gridexBrand.theme,call,independent:true}))})
 const tap=label=>act(async()=>v.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const text=()=>JSON.stringify(v.toJSON())
 await tap('Batteri och sol · manuell prognos')
 await tap('L2')
 const values=['20','10','9','6','6','4','95','90','10','0','0','4','2','0','4','4','0','4']
 for(const [i,n] of values.entries())await act(async()=>v.root.findAllByType('TextInput')[i].props.onChangeText(n))
 await tap('Beräkna egenanvändning')
 assert.equal(requests.length,0)
 assert.match(text(),/Ange om växelriktaren/)
 await tap('Separat växelriktare')
 await tap('Beräkna egenanvändning')
 assert.deepEqual(requests[0],{account,apiVersion:2,action:'siteBattery',mode:'self',capacity:20,stored:10,reserve:9,
   inputLimit:6,outputLimit:6,inverterLimit:4,chargeEfficiency:.95,dischargeEfficiency:.9,load:6,solar:0,
   phaseProfile:{other:[0,2,4],solar:[0,0,0],limits:[4,4,4],phases:[1],siteLimit:10,inverter:'separate'}})
 assert.match(text(),/inte tillgängligt/)
 reply={netByPhase:[0,0,4],initialOverload:true,overloaded:false}
 await tap('Beräkna egenanvändning')
 assert.match(text(),/L1 0 kW · L2 0 kW · L3 4 kW/)
 assert.match(text(),/Befintlig överlast/)
 await tap('Utan fasuppgifter')
 assert.doesNotMatch(text(),/Befintlig överlast|Efter 15 minuter/)
 assert.equal(v.root.findAllByType('TextInput').length,10)
 await act(async()=>v.unmount())
})

test('T16 family view limits the recipient to departures and clears stale or revoked results',async()=>{
 const id='a98f296c-c6ef-49e9-bfa4-f8816b335d2d'
 const seen=[]
 let view,invalid=false
 const call=async input=>{
   seen.push(input)
   if(input.action==='familyRequest')return {id}
   if(input.action==='familyLeave')return {id,revoked:true}
   if(input.after===id)return {shares:[]}
   return {next:id,shares:[{id,until:Date.now()+3600000,deadline:Date.now()+300000,validUntil:invalid?1:Date.now()+60000}]}
 }
 const tap=label=>act(async()=>view.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const text=()=>JSON.stringify(view.toJSON())
 await act(async()=>{view=Renderer.create(React.createElement(FamilySharing,{call,theme:gridexBrand.theme}))})
 await tap('Skapa mottagarkod')
 assert.match(text(),new RegExp(id))
 await tap('Hämta delade avresor')
 assert.match(text(),/Nästa avresa/)
 await tap('Visa nästa sida med delningar')
 assert.deepEqual(seen.at(-1),{action:'familyRead',apiVersion:2,after:id})
 assert.doesNotMatch(text(),/Visa nästa sida med delningar/)
 assert.match(text(),/Ingen aktiv delning/)
 invalid=true
 await tap('Hämta delade avresor')
 assert.doesNotMatch(text(),/Nästa avresa/)
 assert.match(text(),/Kunde inte bekräfta/)
 invalid=false
 await tap('Hämta delade avresor')
 await tap('Avsluta delning a98f296c')
 assert.doesNotMatch(text(),/Nästa avresa/)
 assert.deepEqual(seen.at(-1),{action:'familyLeave',apiVersion:2,id})
 assert.ok(seen.every(r=>!('account' in r)&&!('vehicle' in r)))
 await act(async()=>view.unmount())
})

test('T01 T09 T12 two eligible outlets require an explicit choice and a version-matched reply',async()=>{
 const villa={id:crypto.randomUUID(),label:'Villa',maxKw:8,revision:'a'.repeat(64)}
 const cabin={id:crypto.randomUUID(),label:'Stuga',maxKw:4,revision:'b'.repeat(64)}
 const calls=[]
 let view,wrong=false,staleSite=false
 const call=async input=>{
   calls.push(input)
   if(staleSite&&input.action==='rules')return {account:'p',vehicle:'v',siteConflict:true}
   const save=input.action==='rules'
   return {account:'p',vehicle:'v',sites:save?[villa,cabin]:[cabin,villa],siteUnavailable:false,
     siteId:save?(wrong?cabin.id:villa.id):null,version:save?2:1,rule,extra:null,priority:2,exception:null}
 }
 await act(async()=>{view=Renderer.create(React.createElement(EnergyEditor,{account:'p',call,theme:gridexBrand.theme,cars:[{id:'v',plate:'BIL'}]}))})
 const tap=label=>act(async()=>view.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const text=()=>JSON.stringify(view.toJSON())
 await tap('BIL');await tap('Hämta schema');await tap('Spara veckoschema')
 assert.match(text(),/Välj plats/)
 await tap('Stuga · högst 4 kW');await tap('Spara veckoschema')
 assert.equal(calls.length,1)
 await tap('Villa · högst 8 kW')
 wrong=true
 await tap('Spara veckoschema')
 assert.equal(calls.at(-1).siteId,villa.id)
 assert.equal(calls.at(-1).siteRevision,villa.revision)
 assert.doesNotMatch(text(),/Veckoschemat sparades/)
 wrong=false
 staleSite=true
 await tap('Spara veckoschema')
 assert.match(text(),/Laddplatsen har ändrats/)
 assert.equal(calls.at(-1).action,'load')
 await tap('Behåll mina värden')
 await tap('Spara veckoschema')
 assert.match(text(),/Välj plats/)
 staleSite=false
 await tap('Villa · högst 8 kW')
 await tap('Spara veckoschema')
 assert.match(text(),/Veckoschemat sparades/)
 await act(async()=>view.unmount())
})

test('T03 T16 the owner grants and revokes only for the selected vehicle and ignores a late list',async()=>{
 const id=crypto.randomUUID()
 const shares=[{id,until:Date.now()+3600000}]
 const cars=[{id:'one',plate:'Första'},{id:'two',plate:'Andra'}]
 const calls=[]
 let view,signal,finish
 const call=async(input,abort)=>{
   calls.push(input)
   if(input.action==='familyList'){
     signal=abort
     return new Promise(resolve=>{finish=resolve})
   }
   return {account:'p',vehicle:'one',shares:input.action==='familyGrant'?shares:[]}
 }
 const tap=label=>act(async()=>view.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const text=()=>JSON.stringify(view.toJSON())
 const code=()=>view.root.findByProps({accessibilityLabel:'Mottagarkod'})
 await act(async()=>{view=Renderer.create(React.createElement(EnergyEditor,{account:'p',call,family:true,theme:gridexBrand.theme,cars}))})
 assert.doesNotMatch(text(),/Mottagarkod/)
 await tap('Första')
 await act(async()=>code().props.onChangeText('ej giltig'))
 assert.doesNotMatch(text(),/Dela avresetid i 24 timmar/)
 await act(async()=>code().props.onChangeText(id.toUpperCase()))
 await tap('Dela avresetid i 24 timmar')
 assert.match(text(),/Delning aktiverad/)
 assert.equal(code().props.value,'')
 await tap('Avsluta delning '+id.slice(0,8))
 assert.match(text(),/Delningen har avslutats/)
 assert.doesNotMatch(text(),/Avsluta delning/)
 assert.deepEqual(calls,['familyGrant','familyRevoke'].map(action=>({action,apiVersion:2,account:'p',vehicle:'one',id})))
 await act(async()=>{void view.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')==='Visa delningar').props.onPress()})
 await tap('Andra')
 assert.equal(signal.aborted,true)
 await act(async()=>finish({account:'p',vehicle:'one',shares}))
 assert.doesNotMatch(text(),/Avsluta delning|Delningen har avslutats/)
 await act(async()=>view.unmount())
})

test('preview retains notification choices, failed reload clears current departure and vehicle changes isolate drafts',async()=>{
 const deadline=Date.now()+3600000
 const risk='Risk att missa målet'
 let view,offline=false,revision=1,choices={risk:true,interruption:false,ready:false}
 const call=async input=>{
   const {account,vehicle,action}=input
   if(offline)throw Error('offline')
   if(action==='preview')return {account,vehicle,deadline,earliest:null,shared:true,existingOverload:false,execution:'not_dispatched',
     ready:deadline,required:4.5,delivered:4.5,projected:null,cost:5.04,complete:true,missing:0,
     slots:[1,2,1.5].map((kwh,i)=>({from:deadline+(i-3)*900000,to:deadline+(i-2)*900000,kwh,ore:112,cost:kwh*1.12}))}
   if(action==='notices'){
     assert.equal(input.revision,revision)
     revision++
     choices=input.choices
   }
   return {account,vehicle,rule,deadline,exception:null,version:1,notices:{revision,choices}}
 }
 const button=label=>view.root.findAllByType('Pressable').find(b=>b.findAllByType('Text').some(t=>t.children.join('')===label))
 const tap=label=>act(async()=>button(label).props.onPress())
 const text=()=>JSON.stringify(view.toJSON())
 await act(async()=>{view=Renderer.create(React.createElement(EnergyEditor,{theme:gridexBrand.theme,account:'demo',call,cars:[{id:'one',plate:'ABC111'},{id:'two',plate:'ABC222'}]}))})
 try{
   await tap('ABC111');await tap('Hämta schema')
   for(let i=0;i<2;i++){
     await tap('Visa förslag')
     assert.equal(button(risk).props.accessibilityState.selected,true)
     assert.match(text(),/delad effekt kan variera/)
     assert.doesNotMatch(text(),/konstant effekt/)
     for(const power of [4,8,6])assert.ok(text().includes('Medeleffekt '+power+' kW'))
   }
   await tap(risk)
   assert.equal(button(risk).props.accessibilityState.selected,false)
   assert.match(text(),/Nästa avresa/)
   offline=true
   await tap('Hämta schema')
   assert.doesNotMatch(text(),/Nästa avresa|Spara veckoschema|Risk att missa målet/)
   await tap('ABC222')
   assert.doesNotMatch(text(),/Nästa avresa|Lokala testaviseringar|Medeleffekt/)
 }finally{await act(async()=>view.unmount())}
})
