import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React from '../apps/mobile/node_modules/react/index.js'
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js'
import {gridexBrand} from '../apps/mobile/brands/gridex.mjs'
import {BatteryEditor,EnergyEditor} from '../apps/mobile/src/EnergyEditor.tsx'
import {call,cars} from '../scripts/mobile-integration/energy/source.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act}=Renderer

// Replay selectors and effects against real components. Device scrolling, keyboard and AX need Maestro.
test('Offline energy journey matches the labels and state transitions used by Maestro',async t=>{
 const old=process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL
 process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL='true'
 t.after(()=>{if(old===undefined)delete process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL;else process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL=old})
 const props={account:'trial',theme:gridexBrand.theme,call}
 let view
 await act(async()=>{view=Renderer.create(React.createElement(React.Fragment,null,
   React.createElement(EnergyEditor,{...props,cars,family:true}),React.createElement(BatteryEditor,props)))})
 const flow=readFileSync(new URL('../scripts/mobile-integration/energy/journey.yaml',import.meta.url),'utf8')
 for(const [,action,label] of flow.matchAll(/(?:- |    )(tapOn|element|assertVisible|assertNotVisible|inputText): "([^"]+)"/g)){
   if(label==='Isolerat energiprov')continue
   if(action==='inputText'){
     await act(async()=>view.root.findByProps({accessibilityLabel:'Mottagarkod'}).props.onChangeText(label))
   }else if(action==='tapOn'){
     if(label==='Mottagarkod')continue
     const buttons=view.root.findAllByType('Pressable').filter(b=>b.findByType('Text').children.join('')===label)
     assert.equal(buttons.length,1,label)
     assert.ok(!buttons[0].props.disabled,label)
     await act(async()=>buttons[0].props.onPress())
   }else{
     const visible=view.root.findAllByType('TextInput').some(b=>b.props.accessibilityLabel===label)||view.root.findAllByType('Text').some(b=>new RegExp('^'+label+'$').test(b.children.join('')))
     assert.equal(visible,action!=='assertNotVisible',label)
   }
 }
 await act(async()=>view.unmount())
})
