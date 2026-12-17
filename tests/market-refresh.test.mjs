import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'

test('market page refreshes once per new quarter or return from background, then cleans up',t=>{
 const source=readFileSync(new URL('../app/(public)/elpriser/elpris-idag/RefreshPrices.ts',import.meta.url),'utf8')
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const page={},events=new EventTarget()
 const start=Date.parse('2026-10-25T00:59:55Z')
 t.mock.timers.enable({apis:['Date','setTimeout'],now:start})
 let cleanup,refreshes=0,ref
 const deps={react:{useRef:value=>ref??={current:value},useEffect:fn=>{cleanup=fn()}},'next/navigation':{useRouter:()=>({refresh:()=>refreshes++})}}
 new Function('exports','require','document','window',code)(page,key=>deps[key],events,events)
 page.default({renderedAt:start})
 assert.equal(refreshes,0)
 t.mock.timers.tick(5000)
 assert.equal(refreshes,1)
 cleanup()
 page.default({renderedAt:start+1})
 assert.equal(refreshes,1)
 events.hidden=true
 events.dispatchEvent(new Event('visibilitychange'))
 t.mock.timers.tick(1800000)
 assert.equal(refreshes,1)
 events.hidden=false
 events.dispatchEvent(new Event('visibilitychange'))
 events.dispatchEvent(new Event('pageshow'))
 assert.equal(refreshes,2)
 cleanup()
 t.mock.timers.tick(900000)
 events.dispatchEvent(new Event('pageshow'))
 assert.equal(refreshes,2)
})
