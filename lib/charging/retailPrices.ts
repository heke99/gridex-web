import {z} from 'zod'
import {quarterMs,validRetailRange,type RetailRange,type RetailQuarter,type RetailSeries} from '../../packages/mobile-foundation/src/retailPrices'

const id=z.string().min(1).max(256).refine(s=>s.trim()===s&&!/[\p{C}]/u.test(s))
const timestamp=z.int().min(0).max(8640000000000000)
const aligned=timestamp.multipleOf(quarterMs)
const request=z.strictObject({facility_reference:id,from:aligned,to:aligned})
const period={
 contract_reference:id,area:z.enum(['SE1','SE2','SE3','SE4']),contractVersion:z.int().positive(),
 kind:z.enum(['quarter','monthly','fixed','portfolio']),validFrom:aligned,validTo:aligned
}
const delivery=z.strictObject({...period,direction:z.literal('consumption'),confirmed:z.literal(true)})
 .refine(d=>d.validFrom<d.validTo)
const binding=z.strictObject({subject:id,account:id,facility_reference:id,deliveries:z.array(delivery).min(1).max(256)})
const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit'})
const record=z.strictObject({
 ...period,account:id,facility_reference:id,direction:z.enum(['consumption','production']),
 priceRevision:z.int().positive(),priceStatus:z.enum(['preliminary','final','corrected']),priceSource:id,
 retrievedAt:timestamp,currency:z.literal('SEK'),unit:z.literal('ore/kWh'),vatIncluded:z.literal(true),
 vatRate:z.number().min(0).max(1),markup:z.int(),
 includedComponents:z.array(z.enum(['energy','vat','markup'])).length(3).refine(v=>new Set(v).size===3),
 microOre:z.int().min(-1e10).max(1e10)
}).refine(r=>r.validFrom<r.validTo&&(r.kind!=='quarter'||r.validTo-r.validFrom===quarterMs)&&
  (!['monthly','portfolio'].includes(r.kind)||month.format(r.validFrom)===month.format(r.validTo-1)))
const page=z.strictObject({snapshot:id,records:z.array(record).max(8192),nextCursor:id.nullish()})
type Price=z.infer<typeof record>
type Binding=z.infer<typeof binding>
type ReadContext={subject:string;account:string;asOf:number}
export type RetailSource={
 bindings:(subject:string,facility:string,signal?:AbortSignal)=>Promise<unknown>
 page:(query:RetailRange&{subject:string;cursor?:string;snapshot?:string},signal?:AbortSignal)=>Promise<unknown>
}
type Result={status:400|403|503}|{status:200;series:RetailSeries}
type Reason=Extract<RetailQuarter,{priceStatus:'missing'}>['reason']
const missing=(from:number,reason:Reason):RetailQuarter=>({from,priceStatus:'missing',reason,microOre:null})

function select(from:number,links:Binding['deliveries'],prices:Price[]):RetailQuarter{
 const contracts=links.filter(d=>d.validFrom<=from&&from<d.validTo)
 if(contracts.length!==1)return missing(from,contracts.length?'overlap':'binding')
 if(!prices.length)return missing(from,'gap')
 const [link]=contracts
 const first=prices[0]
 if(prices.some(p=>p.contract_reference!==link.contract_reference||p.contractVersion!==link.contractVersion||
    p.kind!==link.kind||p.area!==link.area||p.validFrom!==first.validFrom||p.validTo!==first.validTo))
   return missing(from,'overlap')
 prices.sort((a,b)=>a.priceRevision-b.priceRevision)
 if(prices.some((p,i)=>i>0&&(prices[i-1].priceRevision===p.priceRevision||prices[i-1].retrievedAt>p.retrievedAt)))
   return missing(from,'duplicate')
 const {contract_reference,contractVersion,priceRevision,kind,area,priceStatus,priceSource,retrievedAt,microOre}=prices[prices.length-1]
 return {from,contract_reference,contractVersion,priceRevision,kind,area,priceStatus,priceSource,retrievedAt,microOre}
}

// The trusted session and clock are separate from request input. No default transport or fallback price.
export async function readRetailPrices(context:ReadContext,input:unknown,source:RetailSource,signal?:AbortSignal):Promise<Result>{
 const query=request.safeParse(input)
 if(!id.safeParse(context?.subject).success||!id.safeParse(context.account).success)return {status:403}
 if(!query.success)return {status:400}
 const {subject,account,asOf}=context
 const range={...query.data,account,asOf}
 if(!validRetailRange(range))return {status:400}
 const {facility_reference,from,to}=range
 try{
   signal?.throwIfAborted()
   const links=z.array(binding).length(1).safeParse(await source.bindings(subject,facility_reference,signal))
   const link=links.success?links.data[0]:null
   if(!link||link.subject!==subject||link.account!==account||link.facility_reference!==facility_reference)return {status:403}
   let snapshot:string|undefined,cursor:string|undefined,work=0
   const seen=new Set<string>()
   const buckets:Price[][]=Array.from({length:(to-from)/quarterMs},()=>[])
   do{
     signal?.throwIfAborted()
     const result=page.parse(await source.page({...range,subject,cursor,snapshot},signal))
     if(snapshot!==undefined&&result.snapshot!==snapshot)return {status:503}
     snapshot=result.snapshot
     cursor=result.nextCursor??undefined
     if(cursor){
       if(seen.has(cursor)||seen.size>=63)return {status:503}
       seen.add(cursor)
     }
     for(const p of result.records){
       if(p.account!==account||p.facility_reference!==facility_reference)return {status:403}
       if(p.direction!=='consumption'||p.retrievedAt>asOf)continue
       for(let at=Math.max(p.validFrom,from);at<Math.min(p.validTo,to);at+=quarterMs){
         if(++work>65536)return {status:503}
         buckets[(at-from)/quarterMs].push(p)
       }
     }
   }while(cursor)
   signal?.throwIfAborted()
   const quarters=buckets.map((prices,i)=>select(from+i*quarterMs,link.deliveries,prices))
   return {status:200,series:{...range,apiVersion:2,invoiceAmount:null,quarters}}
 }catch{return {status:503}}
}
