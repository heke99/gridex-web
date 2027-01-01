import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { MobileTheme } from '../../../packages/mobile-foundation/src/brand';
import type { CustomerRow, Resource } from './customerData';
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';
import { powerOfAttorneyScopeLabel } from '../../../packages/mobile-foundation/src/customerDetails';
import { calendarDate, customerRowStatus } from './listTools';
const dates = new Set(['createdAt','acceptedAt','validFrom','validTo','revokedAt']);
function fieldText(resource: Resource, row: CustomerRow, key: string) {
 const value = row[key];
 if (resource === 'archive' && key === 'scope' && value === '') return 'Inga befogenheter';
 if (value === null || value === undefined || value === '') return 'Uppgift saknas';
 if (key === 'status') return customerRowStatus(resource, row);
 if (key === 'scope') return [...new Set(String(value).split(', ').map(powerOfAttorneyScopeLabel))].join(', ');
 return dates.has(key) ? calendarDate(value) : value;
}
const fields: Partial<Record<Resource, Record<string,string>>> = {
 profile:{email:'E-post',phone:'Telefon',customerNumber:'Kundnummer',customerType:'Kundtyp',status:'Status'},
 documents:{type:'Dokumenttyp',version:'Version',createdAt:'Datum'},
 archive:{verification:'Verifikationsnummer',status:'Status',scope:'Omfattning vid godkännandet',contractReference:'Avtal',facilityReference:'Anläggning'},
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
  {Object.entries(fields[resource]??{}).map(([key,label])=><Text key={key} style={{color:t.muted}}>{label}: {fieldText(resource,row,key)}</Text>)}
  {resource==='powers' && typeof row.revokedAt === 'string' && <Text style={{color:t.muted}}>Återkallad: {calendarDate(row.revokedAt)}</Text>}
  {resource==='documents' && typeof row.contractReference === 'string' && <Text style={{color:t.muted}}>Avtal: {row.contractReference}</Text>}
  {resource==='archive' && (row.archiveStatus === 'archived_unverified' && row.digest && row.verification ? <>
    <Text style={{color:t.muted}}>PDF-filens kontrollsumma kontrolleras innan du väljer var filen ska sparas eller delas.</Text>
    <Pressable accessibilityRole="button" disabled={busy} onPress={open} style={{minHeight:48,justifyContent:'center'}}>
      <Text style={{color:t.accent}}>Hämta och kontrollera fullmakt (PDF)</Text>
    </Pressable>
  </> : <Text style={{color:t.muted}}>{row.archiveStatus === 'missing' ? 'Det finns ännu inget arkiverat dokument.' :
    row.archiveStatus === 'incomplete_evidence' ? 'Underlaget är ofullständigt. Kontakta kundservice.' : 'Dokumentet kan inte hämtas just nu.'}</Text>)}
  {resource==='documents' && (row.availability==='available'?<Pressable accessibilityRole="button" disabled={busy} onPress={open} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:t.accent}}>Öppna dokument i extern läsare</Text></Pressable>:<Text style={{color:t.muted}}>Dokumentet är inte tillgängligt i appen.</Text>)}
 </View>;
}
