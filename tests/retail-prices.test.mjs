import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readRetailPrices} from '../lib/charging/retailPrices.ts'
import {retailView,quarterMs as q} from '../packages/mobile-foundation/src/retailPrices.ts'

const {snapshot,records}=JSON.parse(readFileSync(new URL('./fixtures/retail-snapshot.json',import.meta.url)))
const [fixed,negative,zero,corrected]=records
const from=fixed.validFrom,to=fixed.validTo
const session={subject:'customer-1',account:'A',asOf:to}
const request={facility_reference:'F2',from,to}
const delivery=({contract_reference,area,kind,contractVersion,validFrom,validTo})=>({
 contract_reference,area,kind,contractVersion,validFrom,validTo,confirmed:true,direction:'consumption'
})
const links=[fixed,{...negative,validTo:to}].map(r=>({subject:session.subject,account:r.account,
 facility_reference:r.facility_reference,deliveries:[delivery(r)]}))
const local=(prices=records,bindings=links)=>({
 bindings:async(subject,facility)=>bindings.filter(b=>b.subject===subject&&b.facility_reference===facility),
 page:async({account,facility_reference})=>({snapshot,records:prices.filter(p=>p.account===account&&p.facility_reference===facility_reference)})
})
const read=(source=local(),input=request,ctx=session)=>readRetailPrices(ctx,input,source)
function view(response,input=request,ctx=session){
 assert.equal(response.status,200)
 const model=retailView(response.series,{...input,account:ctx.account,asOf:ctx.asOf})
 assert.ok(model)
 assert.equal(model.invoiceAmount,null)
 return model.rows
}
test('Two homes in SE3 retain different agreements independent of ordering and revision cutoff',async()=>{
 for(const source of [local(),local([...records].reverse(),[...links].reverse())]){
   const f1={...request,facility_reference:'F1'}
   const fixedRows=view(await read(source,f1),f1)
   assert.deepEqual(fixedRows.map(r=>r.ore),[112,112,112])
   assert.match(fixedRows[0].label,/K1 · SE3 · Fastpris/)
   const early={...session,asOf:to-1}
   const previous=view(await read(source,request,early),request,early)
   assert.deepEqual(previous.map(r=>r.ore),[-50,0,null])
   assert.match(previous[0].label,/K2 · SE3 · Kvartspris.*fastställt.*pris v1/)
   const latest=view(await read(source))
   assert.deepEqual(latest.map(r=>r.ore),[-25,0,null])
   assert.match(latest[0].label,/rättat.*pris v2.*2026-12-01T00:45/)
   assert.equal(latest[2].reason,'gap')
 }
})
test('Binding, untrusted fields, invalid intervals and response scope fail closed',async()=>{
 const bound=links[1]
 for(const bindings of [[],[bound,bound],[{...bound,subject:'other'}],[{...bound,account:'other'}],[links[0]],
   [{...bound,deliveries:[{...bound.deliveries[0],confirmed:false}]}]]){
   const result=await read({bindings:async()=>bindings,page:async()=>assert.fail()})
   assert.deepEqual(result,{status:403})
 }
 for(const patch of [{account:'A'},{price:0},{from:from+1},{to:from},{to:from+33*86400000},{subject:'other'},{cursor:'x'}])
   assert.deepEqual(await read(local(),{...request,...patch}),{status:400})
 for(const extra of [fixed,{...negative,account:'B'}]){
   assert.deepEqual(await read({...local(),page:async()=>({snapshot,records:[negative,extra]})}),{status:403})
 }
})
test('Unclear VAT, pricing components, currency or source never default to zero or spot',async()=>{
 for(const patch of [{currency:'EUR'},{unit:'SEK/kWh'},{vatIncluded:false},{markup:null},{vatRate:null},{microOre:null},
   {includedComponents:['energy','vat','vat']},{priceSource:''},{priceRevision:0},{priceStatus:'estimate'},
   {validTo:to},{validFrom:from+1},{kind:'spot'},{microOre:0.1},{invoiceAmount:0}]){
   assert.deepEqual(await read(local([{...negative,...patch}])),{status:503})
 }
 for(const [extra,reason] of [[{...negative,area:'SE4'},'overlap'],[{...negative,contract_reference:'K1'},'overlap'],
  [{...negative,contractVersion:2},'overlap'],[negative,'duplicate'],[{...negative,priceRevision:9,retrievedAt:from-2*q},'duplicate']]){
   const rows=view(await read(local([negative,zero,extra])))
   assert.equal(rows[0].reason,reason)
   assert.equal(rows[0].ore,null)
   assert.equal(rows[1].ore,0)
 }
 assert.equal(view(await read(local([{...negative,direction:'production'}])))[0].reason,'gap')
})
test('Only an immutable paginated snapshot is accepted. Later failures discard earlier pages',async()=>{
 for(const error of ['none','cycle','snapshot','timeout','aborted']){
   const controller=new AbortController()
   let calls=0
   const source={...local(),page:async query=>{
     calls++
     if(!query.cursor)return {snapshot,records:[negative],nextCursor:'two'}
     assert.equal(query.snapshot,snapshot)
     assert.equal(query.cursor,'two')
     if(error==='timeout')throw Error()
     if(error==='aborted')controller.abort()
     return {snapshot:error==='snapshot'?'new':snapshot,records:[corrected,zero],nextCursor:error==='cycle'?'two':null}
   }}
   const result=await readRetailPrices(session,request,source,controller.signal)
   assert.equal(calls,2)
   if(error==='none')assert.equal(view(result)[0].ore,-25)
   else assert.deepEqual(result,{status:503})
 }
})
test('Confirmed move and change of agreement use half-open quarters with no extrapolation',async()=>{
 const after={...zero,kind:'fixed',contract_reference:'K3',area:'SE4',microOre:95000000}
 const source=deliveries=>local([negative,after],[{...links[1],deliveries}])
 const periods=[delivery(negative),delivery(after)]
 const rows=view(await read(source(periods)))
 assert.deepEqual(rows.map(r=>r.ore),[-50,95,null])
 assert.equal(rows[2].reason,'binding')
 assert.match(rows[1].label,/K3 · SE4/)
 assert.equal(view(await read(source([...periods,delivery(negative)])))[0].reason,'overlap')
})
test('Local delivery month, corrected portfolio and 92/96/100-quarter days',async()=>{
 for(const [iso,n] of [['2026-03-28T23:00Z',92],['2026-03-29T22:00Z',96],['2026-10-24T22:00Z',100]]){
   const start=Date.parse(iso)
   for(const kind of ['monthly','portfolio']){
     const p={...fixed,kind,validFrom:start,validTo:start+n*q,priceStatus:'preliminary',retrievedAt:start}
     const next={...p,priceRevision:2,priceStatus:'corrected',retrievedAt:to,microOre:98000000}
     const source=local([p,next],[{...links[0],deliveries:[delivery(p)]}])
     const input={facility_reference:'F1',from:start,to:p.validTo}
     const early={...session,asOf:start}
     assert.match(view(await read(source,input,early),input,early)[0].label,/preliminärt/)
     const rows=view(await read(source,input),input)
     assert.equal(rows.length,n)
     assert.ok(rows.every(r=>r.ore===98))
     assert.deepEqual(await read(local([{...p,validTo:Date.parse('2026-12-01T00:00Z')}]),input),{status:503})
   }
 }
})
test('Web/app read model rejects mixed contexts, reordered quarters and unsafe presentation values',async()=>{
 const {series}=await read()
 const ctx={...request,account:'A',asOf:to}
 for(const patch of [{account:'B'},{facility_reference:'F1'},{asOf:to-1},{from:from+q},{to:to-q},
    {apiVersion:1},{invoiceAmount:0},{quarters:[...series.quarters].reverse()},{quarters:[]}]){
   assert.equal(retailView({...series,...patch},ctx),null)
 }
 for(const patch of [{retrievedAt:to+1},{contract_reference:' '},{kind:'market'},{microOre:'0'},
   {priceRevision:-1},{priceStatus:'missing',reason:'gap'},{area:'SE5'}]){
   const quarters=[{...series.quarters[0],...patch},...series.quarters.slice(1)]
   assert.equal(retailView({...series,quarters},ctx),null)
 }
})
