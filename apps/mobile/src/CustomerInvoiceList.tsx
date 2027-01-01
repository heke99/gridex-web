import { invoiceAdjustmentLines, invoiceAdjustments } from '../../../packages/mobile-foundation/src/invoiceAdjustments'
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type { MobileTheme } from '../../../packages/mobile-foundation/src/brand';
import { chargingServicePeriodLabel, chargingInvoiceStatusLabels, type ChargingInvoices } from '../../../packages/mobile-foundation/src/chargingInvoices';
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';
import { customerInvoiceStatusLabel, formatCustomerAmount } from '../../../packages/mobile-foundation/src/customerDetails';
import type { CustomerRow } from './customerData';
import { chargingInvoiceWebUrl, chargingWebUrl } from './customerEndpoint';
import { CustomerList } from './CustomerList';

type ChargingInvoiceQuery = {account?: string; cursor?: string};
type ChargingInvoicesResult = {data: ChargingInvoices} | {error: 'link' | 'denied' | 'unavailable' | 'invalid_cursor'};
export type ChargingInvoicesRead = (query: ChargingInvoiceQuery, signal: AbortSignal) => Promise<ChargingInvoicesResult>;

const notices = {
  link: 'Koppla ditt laddkonto för att se laddfakturorna.',
  denied: 'Du har inte åtkomst till laddfakturorna för det här kontot.',
  unavailable: 'Laddfakturorna kan inte hämtas just nu.',
  invalid_cursor: 'Laddfakturasidan kunde inte verifieras. Visa de senaste laddfakturorna igen.',
};
const invoiceMonth = new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'long',timeZone:'UTC'});
const linkStyle = {minHeight:48,justifyContent:'center' as const};
const defaultQuery: ChargingInvoiceQuery = {};

function useChargingInvoices(read?: ChargingInvoicesRead) {
  const [view,setView] = useState<{
    read?: ChargingInvoicesRead; query: ChargingInvoiceQuery; result: ChargingInvoicesResult | null;
  }>(() => ({read,query:defaultQuery,result:null}));
  const current = view.read === read;
  if (!current) setView({read,query:defaultQuery,result:null});
  const query = current ? view.query : defaultQuery;
  useEffect(() => {
    if (!read || !current) return;
    const controller = new AbortController();
    const finish = (result: ChargingInvoicesResult) =>
      setView(latest => latest.read === read && latest.query === query ? {...latest,result} : latest);
    const timeout = setTimeout(() => {
      controller.abort();
      finish({error:'unavailable'});
    },15_000);
    void read(query,controller.signal).then(page => {
      if (!controller.signal.aborted) finish(page);
    }).catch(() => {
      if (!controller.signal.aborted) finish({error:'unavailable'});
    }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  },[current,query,read]);

  const load = (next: ChargingInvoiceQuery = {}) => setView({read,query:{...next},result:null});
  return {query,result:current && read ? view.result : null,load};
}

export function CustomerInvoiceList({ electricity, electricityIssuer = 'Gridex El AB', electricityHasMore, busy, theme, read, webOrigin, loadMore, reloadElectricity, openElectricity }: {
  electricity: CustomerRow[] | null;
  electricityIssuer?: string | null;
  electricityHasMore: boolean;
  busy: boolean;
  theme: MobileTheme;
  read?: ChargingInvoicesRead;
  webOrigin?: string;
  loadMore: () => void;
  reloadElectricity: () => void;
  openElectricity: (reference: string) => void;
}) {
  const {query,result,load} = useChargingInvoices(read);
  const [linkFailed,setLinkFailed] = useState(false);
  const page = result && 'data' in result ? result.data : null;
  const notice = result && 'error' in result ? result.error : null;
  const chargingAccount = page?.accountId;
  const chargingRows = new Map((page?.items ?? []).map(item => [`laddfaktura:${item.subscriptionId}:${item.month}`,item]));
  const rows = [...(electricity ?? []).map(row => ({...row,issuer:row.issuer ?? electricityIssuer})),...Array.from(chargingRows,([reference,item]) => ({
    reference,number:item.invoiceNumber,status:item.status,invoiceSource:'charging',
    periodStart:item.month+'-01',issuer:item.issuer,
  }))];
  const button = {minHeight:48,padding:14,borderRadius:12,backgroundColor:theme.accent};
  const text = {color:theme.text};
  const muted = {color:theme.muted};
  const accent = {color:theme.accent};
  const openWeb = async (target: () => string) => {
    setLinkFailed(false);
    try { await Linking.openURL(target()); }
    catch { setLinkFailed(true); }
  };

  return <View style={{gap:12}}>
    {(electricity || rows.length > 0) && <CustomerList partial={Boolean(electricityHasMore || read && (!page || page.nextCursor))} resource="invoices" rows={rows} theme={theme}>{row => {
      const charging = chargingRows.get(row.reference);
      if (charging && chargingAccount) {
        return <View style={{gap:6,paddingVertical:10}}>
          <Text style={{...text,fontWeight:'600'}}>{charging.invoiceNumber}</Text>
          <Text style={muted}>Laddfaktura · {charging.issuer}</Text>
          <Text style={muted}>Avräkningsperiod {invoiceMonth.format(new Date(charging.month+'-01T00:00:00Z'))}</Text>
          <Text style={muted}>Status: {chargingInvoiceStatusLabels[charging.status]}</Text>
          <Text style={muted}>{chargingServicePeriodLabel(charging)}</Text>
          {webOrigin && <Pressable accessibilityRole="link" style={linkStyle}
            accessibilityLabel={`Öppna laddfaktura ${charging.invoiceNumber} på webben`}
            onPress={() => void openWeb(() => chargingInvoiceWebUrl(webOrigin,chargingAccount,charging.subscriptionId,charging.month))}>
            <Text style={accent}>Öppna laddfakturan på webben</Text>
          </Pressable>}
        </View>;
      }
      const periodStart = formatCustomerDate(typeof row.periodStart === 'string' ? row.periodStart : null);
      const periodEnd = formatCustomerDate(typeof row.periodEnd === 'string' ? row.periodEnd : null);
      return <View style={{gap:6,paddingVertical:10}}>
        <Text style={{...text,fontWeight:'600'}}>{String(row.number ?? row.reference)}</Text>
        <Text style={muted}>Elfaktura{typeof row.issuer === 'string' && row.issuer ? ' · '+row.issuer : ''}</Text>
        {periodStart !== '—' && periodEnd !== '—' && <Text style={muted}>Period {periodStart} – {periodEnd}</Text>}
        {periodStart !== '—' && periodEnd === '—' && <Text style={muted}>Periodstart {periodStart}</Text>}
        {periodStart === '—' && periodEnd !== '—' && <Text style={muted}>Periodslut {periodEnd}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => openElectricity(row.reference)} style={button}>
          <Text style={{color:theme.accentText}}>Visa fakturadetaljer</Text>
        </Pressable>
        <Text style={text}>Totalt inklusive moms: {typeof row.amount === 'number' ? formatCustomerAmount(row.amount, typeof row.currency === 'string' ? row.currency : null) : 'Belopp saknas'}</Text>
        {invoiceAdjustmentLines(invoiceAdjustments(row, 'app'), typeof row.status === 'string' ? row.status : null,
          typeof row.paidAt === 'string' ? row.paidAt : null, typeof row.amount === 'number' ? row.amount : null).map(line =>
          <Text key={line.label} style={text}>{line.label}: {line.amount === null ? 'Uppgift saknas' :
            formatCustomerAmount(line.amount, typeof row.currency === 'string' ? row.currency : null)}</Text>)}
        <Text style={muted}>Förfallodag: {formatCustomerDate(typeof row.dueDate === 'string' ? row.dueDate : null)}</Text>
        {typeof row.paidAt === 'string' && formatCustomerDate(row.paidAt) !== '—' && <Text style={muted}>Betald: {formatCustomerDate(row.paidAt)}</Text>}
        <Text style={muted}>Status: {customerInvoiceStatusLabel(typeof row.status === 'string' ? row.status : null)}</Text>
      </View>;
    }}</CustomerList>}
    {electricityHasMore && <Pressable accessibilityRole="button" disabled={busy} onPress={loadMore} style={button}>
      <Text style={{color:theme.accentText}}>{read ? 'Visa fler elfakturor' : 'Visa fler fakturor'}</Text>
    </Pressable>}
    {read && !result && <ActivityIndicator accessibilityLabel="Hämtar laddfakturor" color={theme.accent} />}
    {notice && <Text accessibilityRole="alert" style={text}>{notices[notice]}</Text>}
    {notice === 'link' && webOrigin && <Pressable accessibilityRole="link" style={linkStyle}
      onPress={() => void openWeb(() => chargingWebUrl(webOrigin))}>
      <Text style={accent}>Koppla laddkontot på webben</Text>
    </Pressable>}
    {page?.nextCursor && !page.items.length && <Text style={muted}>Den här sidan saknar verifierade laddfakturor. Du kan söka vidare bland äldre fakturor.</Text>}
    {page?.nextCursor && chargingAccount && <Pressable accessibilityRole="button" style={linkStyle}
      onPress={() => load({account:chargingAccount,cursor:page.nextCursor ?? undefined})}>
      <Text style={accent}>Visa äldre laddfakturor</Text>
    </Pressable>}
    {(query.cursor || notice === 'denied') && <Pressable accessibilityRole="button" style={linkStyle} onPress={() => load()}>
      <Text style={accent}>Visa senaste laddfakturorna</Text>
    </Pressable>}
    <Pressable accessibilityRole="button" disabled={busy} style={button} onPress={() => {
      reloadElectricity();
      if (read) load(query);
    }}>
      <Text style={{color:theme.accentText,textAlign:'center'}}>Hämta igen</Text>
    </Pressable>
    {linkFailed && <Text accessibilityRole="alert" style={text}>Mina sidor kunde inte öppnas.</Text>}
  </View>;
}
