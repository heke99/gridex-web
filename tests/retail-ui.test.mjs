import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import MobileReact from '../apps/mobile/node_modules/react/index.js'
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js'
import {gridexBrand} from '../apps/mobile/brands/gridex.mjs'
import {RetailQuarter as Web} from '../app/mina-sidor/laddning/RetailQuarter.tsx'
import {RetailQuarter as Mobile} from '../apps/mobile/src/RetailQuarter.tsx'
import {readRetailPrices} from '../lib/charging/retailPrices.ts'
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {snapshot,records}=JSON.parse(readFileSync(new URL('./fixtures/retail-snapshot.json',import.meta.url)))
const {validFrom:from,validTo:to}=records[0]

test('Web and mobile show only the selected facility, price version and quarter, clearing earlier prices on mismatch',async()=>{
 let native
 for(const [facility_reference,asOf,selected,label,wrong] of [
   ['F1',to,from,/K1 · SE3 · Fastpris · 112 öre\/kWh/],
   ['F2',to-1,from,/K2 · SE3 · Kvartspris · -50 öre\/kWh · fastställt.*pris v1/],
   ['F2',to,from,/K2 · SE3 · Kvartspris · -25 öre\/kWh · rättat.*pris v2/],
   ['F2',to,from+900000,/Kvartspris · 0 öre\/kWh/],
   ['F2',to,from+1800000,/Avtalspris saknas/],
   ['F2',to,from,/Avtalspris saknas/,'wrong']
 ]){
   const query={facility_reference,from,to}
   const context={subject:'customer',account:'A',asOf}
   const {contract_reference,area,kind,contractVersion}=records.find(r=>r.facility_reference===facility_reference)
   const {series}=await readRetailPrices(context,query,{
     bindings:async(subject,facility)=>[{subject,account:'A',facility_reference:facility,deliveries:[{
       contract_reference,area,kind,contractVersion,direction:'consumption',validFrom:from,validTo:to,confirmed:true}]}],
     page:async()=>({snapshot,records:records.filter(r=>r.facility_reference===facility_reference)})
   })
   assert.ok(series)
   const expected={...query,account:wrong??'A',asOf}
   const props={expected,response:series,from:selected}
   const html=renderToStaticMarkup(React.createElement(Web,props))
   await Renderer.act(async()=>{
     const element=MobileReact.createElement(Mobile,{...props,theme:gridexBrand.theme})
     if(native)native.update(element)
     else native=Renderer.create(element)
   })
   for(const text of [html,JSON.stringify(native.toJSON())]){
     assert.match(text,label)
     if(text.includes('Avtalspris saknas'))assert.doesNotMatch(text,/öre|pris v|K1|K2/)
     else assert.ok(text.includes('Anläggning '+facility_reference))
   }
 }
 await Renderer.act(async()=>native.unmount())
})
