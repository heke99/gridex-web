import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import type { ChargingAppTarget } from '../../../packages/mobile-foundation/src/customerAppLink';
import {
  chargingDetailLabel, chargingOrderTermsDocument, chargingWithdrawalLabel, formatChargingFleetAmount, type ChargingDetail,
} from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate, formatCustomerDateTime } from '../../../packages/mobile-foundation/src/customerDate';
import { customerWebOrigin } from './accountClient';
import { chargingInitialInvoiceWebUrl, chargingWebUrl } from './customerEndpoint';
import type { ChargingReadError } from './ChargingPanel';

export type ChargingDetailRead = (target: ChargingAppTarget, signal: AbortSignal) =>
  Promise<{data: ChargingDetail} | {error: ChargingReadError}>;

const energy = new Intl.NumberFormat('sv-SE', { maximumFractionDigits:2 });

export function ChargingDetailPanel({target, theme, read, back}: {
  target: ChargingAppTarget; theme: MobileBrand['theme']; read: ChargingDetailRead; back: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{revision:number; value:Awaited<ReturnType<ChargingDetailRead>>} | null>(null);
  const [webError, setWebError] = useState(false);
  const [termsError, setTermsError] = useState(false);
  const [invoiceError, setInvoiceError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult({revision,value:{error:'unavailable'}});
    }, 15000);
    void read(target, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({revision,value});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({revision,value:{error:'unavailable'}});
    }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [read, revision, target]);

  const action = {minHeight:48,justifyContent:'center' as const};
  const text = {color:theme.text};
  const value = result?.revision === revision ? result.value : null;
  const denied = value && 'error' in value && value.error === 'denied';
  const order = target.section === 'laddorder' && value && 'data' in value ? value.data : undefined;
  const agreement = order?.agreement;
  const withdrawal = order?.withdrawal;
  const termsDocument = agreement ? chargingOrderTermsDocument(agreement.termsVersion,agreement.termsDocument) : null;
  const termsPdfUrl = termsDocument?.url;
  const openWeb = async () => {
    setWebError(false);
    try { await Linking.openURL(chargingWebUrl(customerWebOrigin ?? 'https://gridex.se', target)); }
    catch { setWebError(true); }
  };
  const openTerms = async (url: string) => {
    setTermsError(false);
    try { await Linking.openURL(url); }
    catch { setTermsError(true); }
  };
  const openInitialInvoice = async (detail: ChargingDetail) => {
    setInvoiceError(false);
    try { await Linking.openURL(chargingInitialInvoiceWebUrl(customerWebOrigin ?? 'https://gridex.se',detail.accountId,detail.id)); }
    catch { setInvoiceError(true); }
  };
  return <View style={{gap:10}}>
    <Pressable accessibilityRole="button" style={action} onPress={back}>
      <Text style={{color:theme.accent}}>{denied ? 'Visa andra laddkonton' : 'Tillbaka till Laddning'}</Text>
    </Pressable>
    <Text accessibilityRole="header" style={[text,{fontSize:20}]}>{target.section === 'laddsession' ? 'Laddsession' : 'Laddorder'}</Text>
    {!value ? <ActivityIndicator accessibilityLabel="Hämtar laddningen" color={theme.accent} /> : 'data' in value ? <>
      <Text style={text}>{chargingDetailLabel(target, value.data)}</Text>
      <Text style={text}>{formatCustomerDate(value.data.createdAt)}</Text>
      {value.data.plate && <Text style={text}>Bil: {value.data.plate}</Text>}
      {value.data.energyWh !== null && <Text style={text}>{energy.format(value.data.energyWh / 1000)} kWh</Text>}
      {order?.initialInvoiceAvailable === true && (order.status === 'paid' || order.status === 'refunded') && <>
        <Pressable accessibilityRole="link" style={action} onPress={() => void openInitialInvoice(order)}>
          <Text style={{color:theme.accent}}>Kontrollera abonnemangets första faktura på webben</Text>
        </Pressable>
        {invoiceError && <Text accessibilityRole="alert" style={text}>Fakturasidan kunde inte öppnas.</Text>}
      </>}
      {order && (order.withdrawalDeadline || withdrawal) && <View style={{gap:6}}>
        <Text accessibilityRole="header" style={text}>Ångerrätt</Text>
        {!withdrawal && <Text style={text}>Ordinarie ångerfrist till och med {order.withdrawalDeadline}.</Text>}
        <Pressable accessibilityRole="link" style={action} onPress={()=>void openWeb()}>
          <Text style={{color:theme.accent}}>Visa beställningen på Mina sidor</Text>
        </Pressable>
        {webError && <Text accessibilityRole="alert" style={text}>Beställningen kunde inte öppnas.</Text>}
        <Text selectable style={text}>{withdrawal ? 'För hjälp med ärendet eller mottagningsbeviset, kontakta ' : 'För att ångra avtalet kan du skriva till '}support@gridex.se. Ange namn och registreringsnummer.</Text>
      </View>}
      {agreement?.termsVersion.startsWith('privat-') && !order?.withdrawalDeadline && !withdrawal && (
        <Text selectable style={text}>Ångerfristen kan inte bekräftas här. För att meddela att du ångrar avtalet, skriv till support@gridex.se. Ange namn och registreringsnummer.</Text>
      )}
      {agreement && <View style={{gap:10}}>
        <Text accessibilityRole="header" style={[text,{fontSize:18}]}>Avtalsuppgifter</Text>
        <Text style={text}>{agreement.name}</Text>
        <View>
          <Text style={text}>Ursprungligt månadspris</Text>
          <Text style={text}>{formatChargingFleetAmount(agreement.amountMinor)}</Text>
          <Text selectable style={text}>Aktuell månadsavgift och eventuell rabatt kan inte verifieras här. Kontrollera perioden på din senaste faktura eller kontakta support@gridex.se.</Text>
        </View>
        <View>
          <Text style={text}>Villkorsversion</Text>
          <Text style={text}>{agreement.termsVersion}</Text>
        </View>
        <View>
          <Text style={text}>Accepterat av kunden</Text>
          <Text style={text}>{formatCustomerDateTime(agreement.acceptedAt)}</Text>
        </View>
        {agreement.confirmedAt && <View>
          <Text style={text}>Bekräftat</Text>
          <Text style={text}>{formatCustomerDateTime(agreement.confirmedAt)}</Text>
        </View>}
        {termsDocument && <View>
          <Text style={text}>Avtalspart</Text>
          <Text style={text}>{termsDocument.issuerName} ({termsDocument.registrationNumber})</Text>
        </View>}
        {termsDocument?.sha256 && <View>
          <Text style={text}>Dokumentets SHA-256</Text>
          <Text selectable style={text}>{termsDocument.sha256}</Text>
        </View>}
        {termsPdfUrl && <>
          <Pressable accessibilityRole="link" style={action} onPress={() => void openTerms(termsPdfUrl)}>
            <Text style={{color:theme.accent}}>Läs godkända villkor (PDF)</Text>
          </Pressable>
          {termsError && <Text accessibilityRole="alert" style={text}>Villkoren kunde inte öppnas.</Text>}
        </>}
      </View>}
      {withdrawal && <View style={{gap:10}}>
        <Text accessibilityRole="header" style={[text,{fontSize:18}]}>Ångerärende</Text>
        <Text style={text}>{chargingWithdrawalLabel(withdrawal.status)}</Text>
        <View>
          <Text style={text}>Mottaget</Text>
          <Text style={text}>{formatCustomerDateTime(withdrawal.receivedAt)}</Text>
        </View>
        {withdrawal.decidedAt && <View>
          <Text style={text}>Beslut registrerat</Text>
          <Text style={text}>{formatCustomerDateTime(withdrawal.decidedAt)}</Text>
        </View>}
        {withdrawal.cancellationConfirmedAt && <View>
          <Text style={text}>Avslut bekräftat</Text>
          <Text style={text}>{formatCustomerDateTime(withdrawal.cancellationConfirmedAt)}</Text>
        </View>}
        {withdrawal.closedAt && <View>
          <Text style={text}>Ärendet avslutat</Text>
          <Text style={text}>{formatCustomerDateTime(withdrawal.closedAt)}</Text>
        </View>}
        {withdrawal.noRefund && <Text style={text}>Beslut om ingen återbetalning, 0 kr</Text>}
        {withdrawal.status === 'closed' && withdrawal.closedAt && withdrawal.refundedAmountMinor && <View>
          <Text style={text}>Återbetalt belopp</Text>
          <Text style={text}>{formatChargingFleetAmount(withdrawal.refundedAmountMinor)}</Text>
        </View>}
      </View>}
    </> : <>
      <Text accessibilityRole="alert" style={text}>{value.error === 'link' ? 'Koppla ditt laddkonto för att se uppgifterna.'
        : value.error === 'denied' ? 'Uppgiften är inte tillgänglig för ditt laddkonto.' : 'Laddningen kan inte hämtas just nu.'}</Text>
      {value.error !== 'denied' && <Pressable accessibilityRole="link" style={action} onPress={() => void openWeb()}>
        <Text style={{color:theme.accent}}>Öppna på webben</Text>
      </Pressable>}
      {value.error === 'unavailable' && <Pressable accessibilityRole="button" style={action} onPress={() => setRevision(previous => previous + 1)}>
        <Text style={{color:theme.accent}}>Försök igen</Text>
      </Pressable>}
      {webError && <Text accessibilityRole="alert" style={text}>Mina sidor kunde inte öppnas.</Text>}
    </>}
  </View>;
}
