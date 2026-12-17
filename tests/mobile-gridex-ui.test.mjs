import test from 'node:test'
import assert from 'node:assert/strict'
import React from '../apps/mobile/node_modules/react/index.js'
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js'
import {gridexBrand} from '../apps/mobile/brands/gridex.mjs'
import {EnergyAppShell} from '../apps/mobile/src/EnergyAppShell.tsx'
import {SupportComposer} from '../apps/mobile/src/SupportComposer.tsx'
import {BatteryEditor,EnergyEditor} from '../apps/mobile/src/EnergyEditor.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act}=Renderer
const theme=gridexBrand.theme

async function mount(t,Component,props){
 let view
 await act(async()=>{view=Renderer.create(React.createElement(Component,props))})
 t.after(async()=>act(async()=>view.unmount()))
 const find=label=>view.root.findAllByType('Pressable').find(e=>e.findAllByType('Text').some(n=>n.children.join('')===label))
 const tap=async label=>{assert.ok(find(label),label);await act(async()=>find(label).props.onPress())}
 return {view,find,tap}
}

test('the support fallback opens the brand address, with a copyable recovery path',async t=>{
 const old=globalThis.__customerAppLinkFixture
 t.after(()=>{globalThis.__customerAppLinkFixture=old})
 let last
 globalThis.__customerAppLinkFixture={open:async url=>{last=url;throw Error('offline')}}
 const {view,tap,find}=await mount(t,EnergyAppShell,{brand:gridexBrand,chargingEnabled:true})
 const tabs=view.root.findByProps({accessibilityRole:'tablist'})
 assert.equal(tabs.props.style[0].flexWrap,'wrap')
 assert.equal(tabs.findAllByType('Pressable').length,6)
 for(const tab of tabs.findAllByType('Pressable')){
   assert.equal(tab.props.style.minWidth,96)
   assert.equal(tab.props.style.flexBasis,undefined)
 }
 await tap('Mer')
 assert.equal(find('Mer').props.accessibilityState.selected,true)
 assert.equal(find('Mer').findByType('Text').props.style.textDecorationLine,'underline')
 await tap('Kundservice på webben')
 assert.equal(last,'https://gridex.se/kundservice')
 assert.equal(view.root.findByProps({accessibilityRole:'alert'}).props.selectable,true)
 globalThis.__customerAppLinkFixture.open=async url=>assert.equal(url,last)
 await tap('Kundservice på webben')
 assert.equal(view.root.findAllByProps({accessibilityRole:'alert'}).length,0)
})

test('inverter and phase are visibly selected, and the last decimal keeps its value on dismiss',async t=>{
 const customerPanel=React.createElement(BatteryEditor,{account:'demo',theme,call:async()=>null,independent:true})
 const {view,tap,find}=await mount(t,EnergyAppShell,{brand:gridexBrand,customerPanel})
 await tap('Batteri och sol · manuell prognos')
 for(const option of ['L2','Delad med solceller']){
   await tap(option)
   assert.equal(find(option).props.accessibilityState.selected,true)
   assert.equal(find(option).findByType('Text').props.style.textDecorationLine,'underline')
 }
 const fields=view.root.findAllByType('TextInput').filter(e=>e.props.keyboardType==='decimal-pad')
 const accessory=view.root.findByType('InputAccessoryView')
 assert.ok(fields.length>1)
 for(const field of fields)assert.equal(field.props.inputAccessoryViewID,accessory.props.nativeID)
 await act(async()=>fields.at(-1).props.onChangeText('2,5'))
 await tap('Klart')
 assert.equal(fields.at(-1).props.value,'2,5')
})

test('a nine-hour proposal keeps all 36 intervals reachable without horizontal scrolling',async t=>{
 const start=Date.now(),q=900000
 const rule={days:[1,3],kw:8,departure:'07:10',goal:{amount:4,unit:'kWh'},tariff:{kind:'fixed',ore:110}}
 const call=async({action,account,vehicle})=>{
  if(action==='load')return {account,vehicle,rule,version:3,exception:null,deadline:start+36*q}
  assert.equal(action,'preview')
  return {account,vehicle,execution:'not_dispatched',complete:true,required:4,delivered:4,missing:0,ready:start+36*q,deadline:start+36*q,earliest:start+2*q,cost:4.4,projected:null,
    slots:Array.from({length:36},(_,i)=>({from:start+i*q,to:start+(i+1)*q,kwh:i>=34?2:0,ore:110,cost:i>=34?2.2:0}))}
 }
 const {view,tap,find}=await mount(t,EnergyEditor,{account:'demo',theme,call,cars:[{id:'one',plate:'ABC111'}]})
 await tap('ABC111')
 await tap('Hämta schema')
 await tap('Visa förslag')
 const quarters=()=>view.root.findAllByType('Pressable').filter(b=>b.props.accessibilityLabel?.includes('Medeleffekt'))
 const seen=new Set()
 for(let n=0;n<9;n++){
   if(n)await tap('Nästa intervall')
   assert.equal(quarters().length,4)
   for(const b of quarters())seen.add(b.props.accessibilityLabel)
 }
 assert.equal(seen.size,36)
 assert.equal(find('Nästa intervall'),undefined)
 await tap('Föregående intervall')
 await tap('Nästa laddkvart')
 assert.equal(quarters()[2].props.accessibilityState.selected,true)
})

test('only the current support category is marked visually and for screen readers',async t=>{
 function Form(){
   const [draft,changeDraft]=React.useState()
   return React.createElement(SupportComposer,{theme,draft,changeDraft,busy:false,submit:async()=>assert.fail()})
 }
 const {find,tap}=await mount(t,Form,{})
 const categories=['Allmänt','Faktura','Flytt','Avtal']
 for(const selected of categories){
   await tap(selected)
   for(const name of categories){
     const button=find(name)
     assert.equal(button.props.accessibilityState.selected,name===selected)
     assert.equal(button.findByType('Text').props.style.textDecorationLine==='underline',name===selected)
   }
 }
})
