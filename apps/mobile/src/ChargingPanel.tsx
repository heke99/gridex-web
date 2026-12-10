import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import { chargingSessionLabels, chargingSubscriptionLabel, type ChargingOverview } from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';
import { customerWebOrigin } from './accountClient';
import { customerEndpoint } from './customerEndpoint';
import { ChargingOrdersPanel, type ChargingOrdersRead } from './ChargingOrdersPanel';

export type ChargingReadError = 'link' | 'denied' | 'unavailable';
export type ChargingRead = (query: {account?:string; cursor?:string}, signal:AbortSignal) =>
  Promise<{ data:ChargingOverview } | { error:ChargingReadError }>;


export function ChargingPanel({theme,read,readOrders,openSession,openOrder}: {
  theme:MobileBrand['theme']; read:ChargingRead; readOrders:ChargingOrdersRead;
  openSession?: (reference: string) => void; openOrder?: (reference: string) => void;
}) {
  const [selection,setSelection] = useState<{account?:string; cursor?:string}>({});
  const [revision,setRevision] = useState(0);
  const [result,setResult] = useState<{key:string; value:Awaited<ReturnType<ChargingRead>>} | null>(null);
  const [webError,setWebError] = useState(false);
  const key = JSON.stringify([selection,revision]);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult({key,value:{error:'unavailable'}});
    },15000);
    void read(selection,controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({key,value});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({key,value:{error:'unavailable'}});
    }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  },[key,read,selection]);

  const openWeb = async () => {
    setWebError(false);
    try {
      const url = new URL('/mina-sidor/laddning',customerEndpoint(customerWebOrigin,'contracts'));
      await Linking.openURL(url.href);
    } catch { setWebError(true); }
  };
  if (result?.key !== key) return <ActivityIndicator accessibilityLabel="Hämtar laddningen" color={theme.accent} />;
  const value = result.value;
  const action = {minHeight:48,justifyContent:'center' as const};
  const text = {color:theme.text};
  if ('error' in value) {
    return <View style={{gap:8}}>
      <Text accessibilityRole="alert" style={text}>{value.error === 'link' ? 'Koppla ditt befintliga laddkonto i Mina sidor.'
        : value.error === 'denied' ? 'Du har inte åtkomst till det här laddkontot.' : 'Laddningen kan inte hämtas just nu.'}</Text>
      {value.error !== 'unavailable' && <Pressable accessibilityRole="link" style={action} onPress={() => void openWeb()}>
        <Text style={{color:theme.accent}}>{value.error === 'link' ? 'Koppla ditt laddkonto' : 'Öppna Laddning på webben'}</Text>
      </Pressable>}
      <Pressable accessibilityRole="button" style={action} onPress={() => {setSelection({});setRevision(previous => previous+1);}}>
        <Text style={{color:theme.accent}}>Försök igen</Text>
      </Pressable>
      {webError && <Text accessibilityRole="alert" style={text}>Mina sidor kunde inte öppnas.</Text>}
    </View>;
  }

  const overview = value.data;
  const plates = new Map(overview.vehicles.map(vehicle => [vehicle.id,vehicle.plate]));
  return <View style={{gap:12}}>
    {overview.accounts.length > 1 && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={text}>Laddkonton</Text>
      {overview.accounts.map(account => <Pressable key={account.id} accessibilityRole="button" style={action}
        accessibilityState={{selected:account.id === overview.accountId}} onPress={() => setSelection({account:account.id})}>
        <Text style={{color:account.id === overview.accountId ? theme.accent : theme.text}}>{account.name}</Text>
      </Pressable>)}
    </View>}
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Bilar</Text>
    {overview.vehicles.length ? overview.vehicles.map(vehicle => <Text style={text} key={vehicle.id}>
      {vehicle.plate} · {vehicle.verified ? 'Verifierad' : 'Väntar på verifiering'}
    </Text>) : <Text style={text}>Inga bilar på kontot.</Text>}
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Abonnemang</Text>
    {overview.subscriptions.length ? overview.subscriptions.map(subscription => <Text style={text} key={subscription.id}>
      {plates.get(subscription.vehicleId) ?? 'Laddabonnemang'} · {chargingSubscriptionLabel(subscription.contract, subscription.billing)} · till {formatCustomerDate(subscription.endsAt)}
    </Text>) : <Text style={text}>Inga abonnemang på kontot.</Text>}
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Laddhistorik</Text>
    {overview.sessions.length ? overview.sessions.map(session => {
      const label = [formatCustomerDate(session.createdAt),plates.get(session.vehicleId),chargingSessionLabels[session.status] ?? 'Status saknas',
        session.energyWh === null ? null : new Intl.NumberFormat('sv-SE',{maximumFractionDigits:2}).format(session.energyWh / 1000) + ' kWh'
      ].filter(Boolean).join(' · ');
      return openSession ? <Pressable key={session.id} accessibilityRole="button" style={action} onPress={() => openSession(session.id)}>
        <Text style={{color:theme.accent}}>{label}</Text>
      </Pressable> : <Text style={text} key={session.id}>{label}</Text>;
    }) : <Text style={text}>Inga laddningar ännu.</Text>}
    {overview.page.nextCursor && <Pressable accessibilityRole="button" style={action}
      onPress={() => setSelection({account:overview.accountId,cursor:overview.page.nextCursor ?? undefined})}>
      <Text style={{color:theme.accent}}>Visa äldre laddningar</Text>
    </Pressable>}
    <ChargingOrdersPanel key={overview.accountId} account={overview.accountId} theme={theme} read={readOrders} openOrder={openOrder} />
  </View>;
}
