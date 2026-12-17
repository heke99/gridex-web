import React,{useState} from 'react';
import {Pressable,Text,TextInput,View} from 'react-native';
import type {MobileTheme} from '../../../packages/mobile-foundation/src/brand';
import { customerInvoiceStatusLabel } from '../../../packages/mobile-foundation/src/customerDetails';
import { chargingInvoiceStatusLabels } from '../../../packages/mobile-foundation/src/chargingInvoices';
import type {CustomerRow,Resource} from './customerData';
import {visibleCustomerRows,loadedSummary,calendarDate} from './listTools';
export function ContractSummary({row,theme:t}:{row:CustomerRow;theme:MobileTheme}){
 const dates = [ ['Önskat startdatum',row.requestedStartDate], ['Bekräftat startdatum',row.confirmedStartDate], ['Faktiskt startdatum',row.actualStartDate] ] as const;
 const prices = [ [row.priceModel==='mixed'?'Fast del':'Fast energipris',row.fixedPrice,'öre/kWh'], ['Påslag',row.markup,'öre/kWh'], ['Rörlig avgift',row.variableFee,'öre/kWh'],
  ['Månadsavgift',row.monthlyFee,'kr/mån'], ['Fakturaavgift',row.invoiceFee,'kr/faktura'],
  ['Bindningstid',row.bindingMonths,'månader'], ['Uppsägningstid',row.noticeMonths,'månader'] ] as const;
 const label = row.lifecycle === 'current' ? 'Gällande avtal' : row.lifecycle === 'upcoming' ? 'Kommande avtal' : row.lifecycle === 'ended' ? 'Avslutat avtal' : row.lifecycle === 'unconfirmed' ? 'Leveransstatus behöver bekräftas' : null;
 return <View style={{gap:6}}>
  {label && <Text style={{color:t.text}}>{label}</Text>}
  {dates.some(([,value])=>typeof value==='string') ? dates.map(([name,value])=> typeof value==='string' &&
    <Text key={name} style={{color:t.text}}>{name}: {calendarDate(value)}</Text>) : <Text style={{color:t.text}}>Avtalsstart: {calendarDate(row.startDate)}</Text>}
  <Text selectable style={{color:t.muted}}>Avtalsreferens: {row.reference}</Text>
  {row.facilityReference && <Text style={{color:t.muted}}>Anläggning: {row.facilityReference}</Text>}
  {(row.energyDirection==='production'||row.energyDirection==='consumption') && <Text style={{color:t.muted}}>{row.energyDirection==='production'?'Produktion':'Förbrukning'}</Text>}
  {row.priceArea && <Text style={{color:t.muted}}>Elområde: {row.priceArea}</Text>}
  {prices.map(([name,value,unit])=>typeof value==='number' && <Text key={name} style={{color:t.muted}}>{name}: {value.toLocaleString('sv-SE',{maximumFractionDigits:4})} {unit}</Text>)}
  {row.priceModel==='mixed' && <Text style={{color:t.muted}}>Rörlig del beräknas enligt avtalet.</Text>}
  {(row.autoRenew==='yes'||row.autoRenew==='no') && <Text style={{color:t.muted}}>Automatisk förlängning: {row.autoRenew==='yes'?'Ja':'Nej'}</Text>}
 </View>;
}
export function CustomerList({resource,rows,theme:t,children,partial=false}:{partial?:boolean;resource:Resource;rows:CustomerRow[];theme:MobileTheme;children:(row:CustomerRow)=>React.ReactNode}){
 const [query,setQuery]=useState(''),[status,setStatus]=useState('all');
 const summary = loadedSummary(resource, rows);
 const orderByInvoicePeriod = resource === 'invoices' && rows.some(row => row.invoiceSource === 'charging');
 const statuses = new Map<string, number>();
 if (resource === 'invoices') {
  for (const row of rows) {
   const label = invoiceRowStatus(row);
   statuses.set(label,(statuses.get(label) ?? 0)+1);
  }
 } else for (const [label,count] of summary.statuses) statuses.set(label,count);
 if(resource==='invoices'&&status!=='all'&&!statuses.has(status))statuses.set(status,0);
 const visible = resource === 'invoices' && status !== 'all'
  ? visibleCustomerRows(resource,rows.filter(row => invoiceRowStatus(row) === status),query,'all',orderByInvoicePeriod)
  : visibleCustomerRows(resource,rows,query,status,orderByInvoicePeriod);
 const searchLabels: Partial<Record<Resource, string>> = {
  invoices: 'Sök fakturanummer eller referens',
  support: 'Sök bland hämtade ärenden',
  contracts: 'Sök avtal',
  sites: 'Sök adress eller anläggnings-ID',
  documents: 'Sök dokument',
  notifications: 'Sök meddelanden',
 };
 const searchLabel = searchLabels[resource];
 return <View style={{gap:12}}>
  <Text accessibilityRole="header" style={{color:t.text}}>{summary.count} {summary.label}</Text>
  <Text style={{color:t.muted}}>Översikten gäller endast poster som hämtats till den här vyn.</Text>
  {resource==='invoices'&&<Text style={{color:t.muted}}>{orderByInvoicePeriod ? 'Senaste fakturaperiod först' : 'Tidigaste förfallodag först'}</Text>}
  {resource==='support'&&<Text style={{color:t.muted}}>Senast uppdaterade först</Text>}
  {[...statuses].map(([label,count])=><Text key={label} style={{color:t.muted}}>{label}: {count}</Text>)}
  {searchLabel&&<>
   <TextInput inputAccessoryViewID="gridex-keyboard-tools" accessibilityLabel={searchLabel} placeholder="Sök i hämtade poster" placeholderTextColor={t.muted} value={query} onChangeText={setQuery} maxLength={160} autoCorrect={false} style={{color:t.text,borderWidth:1,borderColor:t.muted,padding:12,borderRadius:10}}/>
   <View style={{flexDirection:'row',flexWrap:'wrap',gap:10}}>{['all',...[...statuses.keys()].filter(s=>s!=='Uppgift saknas')].map(value=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:status===value}} onPress={()=>setStatus(value)} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:status===value?t.accent:t.muted}}>{value==='all'?'Alla statusar':statuses.get(value)===0?value+' (0)':value}</Text></Pressable>)}</View>
   {(query||status!=='all')&&<Pressable accessibilityRole="button" onPress={()=>{setQuery('');setStatus('all');}} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:t.accent}}>Rensa sökning och filter</Text></Pressable>}
   <Text accessibilityLiveRegion="polite" style={{color:t.muted}}>Visar {visible.length} av {rows.length} hämtade poster</Text>
  </>}
  {visible.length===0&&(!partial||rows.length>0)&&<Text style={{color:t.muted}}>{rows.length?'Inga hämtade poster matchar ditt val.':resource==='invoices'?'Inga fakturor finns att visa.':resource==='support'?'Du har inga ärenden att visa.':'Inga uppgifter finns att visa.'}</Text>}
  {visible.map(row=><React.Fragment key={row.reference}>{children(row)}</React.Fragment>)}
 </View>;
}

function invoiceRowStatus(row: CustomerRow) {
 const {status} = row;
 if (row.invoiceSource === 'charging' && (status === 'open' || status === 'paid' || status === 'uncollectible')) {
  return chargingInvoiceStatusLabels[status];
 }
 return customerInvoiceStatusLabel(typeof status === 'string' ? status : null);
}
