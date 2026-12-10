import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import type { ChargingAppTarget } from '../../../packages/mobile-foundation/src/customerAppLink';
import { chargingDetailLabel, chargingOrderTermsDocument, formatChargingFleetAmount, type ChargingDetail } from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate, formatCustomerDateTime } from '../../../packages/mobile-foundation/src/customerDate';
import { customerWebOrigin } from './accountClient';
import { chargingWebUrl } from './customerEndpoint';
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
  const agreement = target.section === 'laddorder' && value && 'data' in value ? value.data.agreement : undefined;
  const termsDocument = agreement ? chargingOrderTermsDocument(agreement.termsVersion) : null;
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
  return <View style={{gap:10}}>
    <Pressable accessibilityRole="button" style={action} onPress={back}><Text style={{color:theme.accent}}>Tillbaka till Laddning</Text></Pressable>
    <Text accessibilityRole="header" style={[text,{fontSize:20}]}>{target.section === 'laddsession' ? 'Laddsession' : 'Laddorder'}</Text>
    {!value ? <ActivityIndicator accessibilityLabel="Hämtar laddningen" color={theme.accent} /> : 'data' in value ? <>
      <Text style={text}>{chargingDetailLabel(target, value.data)}</Text>
      <Text style={text}>{formatCustomerDate(value.data.createdAt)}</Text>
      {value.data.plate && <Text style={text}>Bil: {value.data.plate}</Text>}
      {value.data.energyWh !== null && <Text style={text}>{energy.format(value.data.energyWh / 1000)} kWh</Text>}
      {agreement && <View style={{gap:10}}>
        <Text accessibilityRole="header" style={[text,{fontSize:18}]}>Avtalsuppgifter</Text>
        <Text style={text}>{agreement.name}</Text>
        <View>
          <Text style={text}>Ursprungligt månadspris</Text>
          <Text style={text}>{formatChargingFleetAmount(agreement.amountMinor)}</Text>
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
        {termsDocument && <>
          <View>
            <Text style={text}>Avtalspart</Text>
            <Text style={text}>{termsDocument.issuerName} ({termsDocument.registrationNumber})</Text>
          </View>
          <Pressable accessibilityRole="link" style={action} onPress={() => void openTerms(termsDocument.url)}>
            <Text style={{color:theme.accent}}>Läs godkända villkor (PDF)</Text>
          </Pressable>
          {termsError && <Text accessibilityRole="alert" style={text}>Villkoren kunde inte öppnas.</Text>}
        </>}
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
