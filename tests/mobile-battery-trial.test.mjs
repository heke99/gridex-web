import test from 'node:test'
import assert from 'node:assert/strict'
import React from '../apps/mobile/node_modules/react/index.js'
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js'
import {gridexBrand} from '../apps/mobile/brands/gridex.mjs'
import {BatteryEditor} from '../apps/mobile/src/EnergyEditor.tsx'
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act}=Renderer
for(const independent of [false,true])test('Battery test tariff requires full four-way comparison metadata on '+(independent?'siteBattery':'battery'),async t=>{
 const old=process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL
 t.after(()=>{if(old===undefined)delete process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL;else process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL=old})
 process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL='true'
 const account=crypto.randomUUID(),requests=[]
 const first=Date.parse('2026-11-30T15:00:00Z')
 const slots=Array.from({length:8},(_,i)=>({from:first+900000*i,to:first+900000*(i+1),kw:0,gridKw:6,
   stored:10,cost:1.68,ore:112,priceRevision:1,priceStatus:'final',overloaded:false}))
 let v,reply={}
 const call=async input=>{
   requests.push(input)
   return {account,execution:'not_dispatched',synthetic:true,tariff:input.trialTariff,slots,stored:10,complete:true,
     initialOverload:false,belowReserve:false,baselineCost:13.44,plannedCost:13.44,reservePercent:45,...reply}
 }
 await act(async()=>{v=Renderer.create(React.createElement(BatteryEditor,{account,theme:gridexBrand.theme,call,independent}))})
 const tap=label=>act(async()=>v.root.findAllByType('Pressable').find(x=>x.findByType('Text').children.join('')===label).props.onPress())
 const text=()=>JSON.stringify(v.toJSON())
 await tap('Batteri och sol · manuell prognos')
 assert.doesNotMatch(text(),/Prova fastpris/)
 await tap('Trefas')
 await tap('Separat växelriktare')
 const values=['20','10','9','6','6','4','95','90','10','2','0','4','2','0','4','2','0','4']
 for(const [i,n] of values.entries())await act(async()=>v.root.findAllByType('TextInput')[i].props.onChangeText(n))
 for(const [label,tariff] of [['kvartspris','quarter'],['månadspris','monthly'],['portföljpris','portfolio'],['fastpris','fixed']]){
   await tap('Prova '+label)
   assert.equal(requests.at(-1).trialTariff,tariff)
   assert.equal(requests.at(-1).mode,'trial')
   assert.equal(requests.at(-1).action,independent?'siteBattery':'battery')
   assert.ok(Buffer.byteLength(JSON.stringify(requests.at(-1)))<2048)
   assert.match(text(),/Med batteri 13,44 kr · avstängt 13,44 kr/)
   assert.equal(text().split('fastställt v1').length,9)
 }
 await act(async()=>v.root.findAllByType('TextInput')[0].props.onChangeText('20,1'))
 assert.doesNotMatch(text(),/fastställt v1/)
 for(const patch of [{account:'another'},{slots:slots.slice(1)},{synthetic:false},{tariff:'monthly'},{execution:'queued'}]){
   reply=patch
   await tap('Prova fastpris')
   assert.doesNotMatch(text(),/fastställt v1/)
   assert.match(text(),/inte tillgängligt/)
 }
 reply={complete:false,reason:'price',slots:[],plannedCost:null,baselineCost:null}
 await tap('Prova kvartspris')
 assert.match(text(),/Ofullständigt provpris/)
 await act(async()=>v.unmount())
})
