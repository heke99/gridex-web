// Display only. The customer and delivery links are resolved on the server.
export const quarterMs=900000
export type RetailRange={account:string;facility_reference:string;from:number;to:number;asOf:number}
export type RetailKind='quarter'|'fixed'|'monthly'|'portfolio'
export type RetailQuarter={from:number}&(
  {priceStatus:'missing';microOre:null;reason:'gap'|'binding'|'overlap'|'duplicate'|'source'}|
  {priceStatus:'preliminary'|'final'|'corrected';microOre:number;contract_reference:string;area:string;
    kind:RetailKind;contractVersion:number;priceRevision:number;retrievedAt:number;priceSource:string})
export type RetailSeries=RetailRange&{apiVersion:2;quarters:RetailQuarter[];invoiceAmount:null}

const labels={quarter:'Kvartspris',fixed:'Fastpris',monthly:'Månadspris',portfolio:'Portföljpris'}
const statuses={preliminary:'preliminärt',final:'fastställt',corrected:'rättat'}
const id=(s:unknown)=>typeof s==='string'&&s.length>0&&s.length<=256&&s.trim()===s&&!/[\p{C}]/u.test(s)
const timestamp=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000
export function validRetailRange(r:RetailRange){
 return !!r&&id(r.account)&&id(r.facility_reference)&&timestamp(r.asOf)&&timestamp(r.from)&&timestamp(r.to)&&
   r.to>r.from&&r.to-r.from<=32*86400000&&r.from%quarterMs===0&&r.to%quarterMs===0
}

// Both clients must supply the original read context. Never reuse an earlier result on mismatch.
export function retailView(raw:unknown,expected:RetailRange){
 const series=raw as RetailSeries
 if(!validRetailRange(expected)||series?.apiVersion!==2||series.invoiceAmount!==null||
    series.account!==expected.account||series.facility_reference!==expected.facility_reference||
    series.from!==expected.from||series.to!==expected.to||series.asOf!==expected.asOf||
    !Array.isArray(series.quarters)||series.quarters.length!==(expected.to-expected.from)/quarterMs)return null
 const rows=[]
 for(const [index,q] of series.quarters.entries()){
   if(!q||q.from!==expected.from+index*quarterMs)return null
   if(q.priceStatus==='missing'){
     if(q.microOre!==null||!['gap','binding','overlap','duplicate','source'].includes(q.reason))return null
     rows.push({from:q.from,ore:null,reason:q.reason,label:'Avtalspris saknas'})
     continue
   }
   if(!Number.isSafeInteger(q.microOre)||Math.abs(q.microOre)>1e10||!id(q.contract_reference)||
      !id(q.priceSource)||!id(q.area)||!/^SE[1-4]$/.test(q.area)||typeof q.kind!=='string'||
      !Object.prototype.hasOwnProperty.call(labels,q.kind)||typeof q.priceStatus!=='string'||
      !Object.prototype.hasOwnProperty.call(statuses,q.priceStatus)||!timestamp(q.retrievedAt)||
      q.retrievedAt>expected.asOf||![q.contractVersion,q.priceRevision].every(v=>Number.isSafeInteger(v)&&v>0))return null
   const ore=q.microOre/1e6
   const label=[q.contract_reference,q.area,labels[q.kind],String(ore).replace('.',',')+' öre/kWh',
      statuses[q.priceStatus],'avtal v'+q.contractVersion,'pris v'+q.priceRevision,
      q.priceSource,new Date(q.retrievedAt).toISOString()].join(' · ')
   rows.push({from:q.from,ore,reason:null,label})
 }
 return {facility:expected.facility_reference,rows,invoiceAmount:null,
   caption:'Elhandel inklusive moms och påslag. Nät, skatt, fasta avgifter och krediter ingår inte.'}
}

export type RetailSelection={response:unknown;expected:RetailRange;from:number}
export function retailQuarterView({response,expected,from}:RetailSelection){
 const view=retailView(response,expected)
 const row=view?.rows.find(q=>q.from===from)
 if(!view||!row)return null
 const time=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',dateStyle:'short',timeStyle:'long'}).format(from)
 return {title:'Anläggning '+view.facility+' · '+time,price:row.label,caption:row.ore===null?null:view.caption}
}
