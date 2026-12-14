import test from 'node:test'
import assert from 'node:assert/strict'
import React from '../apps/mobile/node_modules/react/index.js'
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js'
import {gridexBrand} from '../apps/mobile/brands/gridex.mjs'
import {EnergyEditor} from '../apps/mobile/src/EnergyEditor.tsx'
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
