import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { MobileTheme } from '../../../packages/mobile-foundation/src/brand';
import type { CustomerRow, Resource } from './customerData';
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';
const fields: Partial<Record<Resource, Record<string,string>>> = {
 profile:{email:'E-post',phone:'Telefon',customerNumber:'Kundnummer',customerType:'Kundtyp',status:'Status'},
 documents:{type:'Dokumenttyp',version:'Version',createdAt:'Datum'},
 powers:{scope:'Omfattning',status:'Status',acceptedAt:'Godkänd',validFrom:'Gäller från',validTo:'Gäller till'},
 acceptances:{type:'Typ',documentCode:'Dokument',version:'Version',acceptedAt:'Godkänt',source:'Registrerat via'},
};
export function CustomerExtraPanel({ resource,row,theme:t,busy,open }: {resource:Resource;row:CustomerRow;theme:MobileTheme;busy:boolean;open:()=>void}) {
 if (resource==='notifications') return <View style={{gap:8}}>
  {row.message ? <Text style={{color:t.text}}>{row.message}</Text> : null}
  {typeof row.createdAt==='string' && <Text style={{color:t.muted}}>{formatCustomerDate(row.createdAt, true)}</Text>}
  <Text style={{color:t.muted}}>{row.readAt || row.status==='read' ? 'Läst' : row.status==='unread' ? 'Oläst' : 'Lässtatus saknas'}</Text>
  {typeof row.readAt==='string' && <Text style={{color:t.muted}}>{formatCustomerDate(row.readAt, true)}</Text>}
 </View>;
 return <View style={{gap:8}}>
  {Object.entries(fields[resource]??{}).map(([key,label])=><Text key={key} style={{color:t.muted}}>{label}: {row[key]??'Uppgift saknas'}</Text>)}
  {resource==='documents' && (row.availability==='available'?<Pressable accessibilityRole="button" disabled={busy} onPress={open} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:t.accent}}>Öppna dokument i extern läsare</Text></Pressable>:<Text style={{color:t.muted}}>Dokumentet är inte tillgängligt i appen.</Text>)}
 </View>;
}
