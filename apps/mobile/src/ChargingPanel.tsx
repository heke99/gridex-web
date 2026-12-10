import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import {
  chargingCancellationLabel, chargingSessionLabels, chargingSubscriptionLabel, isActiveChargingSession, type ChargingOverview,
} from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate, formatCustomerDateTime } from '../../../packages/mobile-foundation/src/customerDate';
import { customerWebOrigin } from './accountClient';
import { ChargingOrdersPanel, type ChargingOrdersRead } from './ChargingOrdersPanel';
import { ChargingFleetCostsPanel, ChargingVehiclesPanel, type ChargingFleetCostsRead, type ChargingFleetVehicleCostsRead,
  type ChargingVehiclesRead } from './ChargingFleetPanels';
import { chargingWebUrl } from './customerEndpoint';

export type ChargingReadError = 'link' | 'denied' | 'unavailable';
export type ChargingRead = (query: {account?:string; cursor?:string}, signal:AbortSignal) =>
  Promise<{ data:ChargingOverview } | { error:ChargingReadError }>;

const energy = new Intl.NumberFormat('sv-SE', { maximumFractionDigits:2 });

export function ChargingPanel({theme,read,readOrders,readVehicles,readFleetCosts,readFleetVehicleCosts,openSession,openOrder}: {
  theme:MobileBrand['theme']; read:ChargingRead; readOrders:ChargingOrdersRead;
  readVehicles:ChargingVehiclesRead; readFleetCosts:ChargingFleetCostsRead; readFleetVehicleCosts:ChargingFleetVehicleCostsRead;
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
      await Linking.openURL(chargingWebUrl(customerWebOrigin));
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
  const account = overview.accounts.find(item => item.id === overview.accountId);
  const active = overview.activeSessions;
  const activeIds = new Set(active?.items.map(session => session.id));
  const history = active ? overview.sessions.filter(session => !isActiveChargingSession(session.status) && !activeIds.has(session.id)) : overview.sessions;
  const historyEmpty = active && (selection.cursor || overview.page.hasMore) ? 'Inga avslutade laddningar på den här sidan.'
    : active && (active.items.length || overview.sessions.length) ? 'Inga avslutade laddningar ännu.' : 'Inga laddningar ännu.';
  const sessionRow = (session: {id:string; createdAt:string; status:string}, plate?:string|null, energyWh:number|null = null) => {
    const label = [formatCustomerDate(session.createdAt),plate,chargingSessionLabels[session.status] ?? 'Status saknas',
      energyWh === null ? null : energy.format(energyWh / 1000) + ' kWh'
    ].filter(Boolean).join(' · ');
    return openSession ? <Pressable key={session.id} accessibilityRole="button" style={action} onPress={() => openSession(session.id)}>
      <Text style={{color:theme.accent}}>{label}</Text>
    </Pressable> : <Text style={text} key={session.id}>{label}</Text>;
  };
  return <View style={{gap:12}}>
    {overview.accounts.length > 1 && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={text}>Laddkonton</Text>
      {overview.accounts.map(item => <Pressable key={item.id} accessibilityRole="button" style={action}
        accessibilityState={{selected:item.id === overview.accountId}} onPress={() => setSelection({account:item.id})}>
        <Text style={{color:item.id === overview.accountId ? theme.accent : theme.text}}>{item.name}</Text>
      </Pressable>)}
    </View>}
    <ChargingVehiclesPanel key={`vehicles:${overview.accountId}`} account={overview.accountId} theme={theme} vehicles={overview.vehicles}
      hasMore={overview.vehiclesHasMore} read={readVehicles} />
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Abonnemang</Text>
    {overview.subscriptions.length ? overview.subscriptions.map(subscription => {
      const { cancellation } = subscription;
      return <View style={{gap:6}} key={subscription.id}>
        <Text style={text}>
          {plates.get(subscription.vehicleId) ?? 'Laddabonnemang'} · {chargingSubscriptionLabel(subscription.contract, subscription.billing)}
          {!cancellation?.confirmedEndAt && ` · till ${formatCustomerDate(subscription.endsAt)}`}
        </Text>
        {cancellation && <View style={{gap:4}}>
          <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Uppsägning</Text>
          <Text style={text}>{chargingCancellationLabel(cancellation.status)}</Text>
          {cancellation.requestedAt && <Text style={text}>Begäran registrerad {formatCustomerDateTime(cancellation.requestedAt)}</Text>}
          {cancellation.requestedEndAt && <Text style={text}>Begärt slutdatum {formatCustomerDate(cancellation.requestedEndAt)}</Text>}
          {cancellation.confirmedEndAt && <Text style={text}>Bekräftat slutdatum {formatCustomerDate(cancellation.confirmedEndAt)}</Text>}
        </View>}
      </View>;
    }) : <Text style={text}>Inga abonnemang på kontot.</Text>}
    {active && active.items.length > 0 && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Aktuell laddning</Text>
      {active.items.map(session => sessionRow(session, session.plate))}
      {active.hasMore && <Text style={text}>Fler aktuella laddningar finns.</Text>}
      <Pressable accessibilityRole="button" style={action} onPress={() => {
        setSelection({account:overview.accountId,cursor:selection.cursor});
        setRevision(previous => previous + 1);
      }}>
        <Text style={{color:theme.accent}}>Uppdatera laddning</Text>
      </Pressable>
    </View>}
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Laddhistorik</Text>
    {history.length ? history.map(session => sessionRow(session,plates.get(session.vehicleId),session.energyWh)) : <Text style={text}>{historyEmpty}</Text>}
    {overview.page.nextCursor && <Pressable accessibilityRole="button" style={action}
      onPress={() => setSelection({account:overview.accountId,cursor:overview.page.nextCursor ?? undefined})}>
      <Text style={{color:theme.accent}}>Visa äldre laddningar</Text>
    </Pressable>}
    <ChargingOrdersPanel key={overview.accountId} account={overview.accountId} theme={theme} read={readOrders} openOrder={openOrder} />
    {account?.canReadRoamingCostPeriods === true && <ChargingFleetCostsPanel key={`costs:${overview.accountId}`}
      account={overview.accountId} theme={theme} read={readFleetCosts} readVehicleCosts={readFleetVehicleCosts} />}
  </View>;
}
