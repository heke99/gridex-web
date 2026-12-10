import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import {
  chargingCancellationLabel, chargingSessionLabels, chargingSubscriptionLabel, formatChargingFleetAmount, formatChargingFleetEnergy,
  isActiveChargingSession, type ChargingHomeSettlements, type ChargingOverview,
} from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate, formatCustomerDateTime } from '../../../packages/mobile-foundation/src/customerDate';
import { customerWebOrigin } from './accountClient';
import { ChargingOrdersPanel, type ChargingOrdersRead } from './ChargingOrdersPanel';
import { ChargingFleetCostsPanel, ChargingVehiclesPanel, type ChargingFleetCostsRead, type ChargingFleetVehicleCostsRead,
  type ChargingVehiclesRead } from './ChargingFleetPanels';
import { chargingWebUrl } from './customerEndpoint';
import { useChargingPage, type ChargingPageRead } from './useChargingPage';

export type ChargingReadError = 'link' | 'denied' | 'unavailable';
type ChargingSelection = {account?:string; cursor?:string};
type OverviewRequest = {selection:ChargingSelection; accessChanged?:boolean};
export type ChargingRead = (query: ChargingSelection, signal:AbortSignal) =>
  Promise<{ data:ChargingOverview } | { error:ChargingReadError | 'invalid_cursor' }>;
export type ChargingHomeSettlementsRead = (query: {account:string; subscription:string; cursor?:string}, signal:AbortSignal) =>
  ReturnType<ChargingPageRead<ChargingHomeSettlements>>;

const energy = new Intl.NumberFormat('sv-SE', { maximumFractionDigits:2 });
const action = {minHeight:48,justifyContent:'center' as const};
const homeSettlementErrors: Record<ChargingReadError, string> = {
  link:'Koppla ditt laddkonto för att se hemunderlaget.',
  denied:'Du har inte åtkomst till hemunderlaget för det här abonnemanget.',
  unavailable:'Hemunderlaget kan inte hämtas just nu.',
};

function recheckOnAccessChange<Query extends {account:string}, Result extends {data:unknown} | {error:ChargingReadError}>(
  read: (query:Query, signal:AbortSignal) => Promise<Result>, recheck: (account:string) => void,
) {
  return async (query:Query, signal:AbortSignal): Promise<Result> => {
    const result = await read(query, signal);
    if (!signal.aborted && 'error' in result && (result.error === 'denied' || result.error === 'link')) recheck(query.account);
    return result;
  };
}

function HomeSettlementPanel({account,subscription,theme,read,back}: {
  account:string; subscription:string; theme:MobileBrand['theme']; read:ChargingHomeSettlementsRead; back:() => void;
}) {
  const readSubscription = useCallback<ChargingPageRead<ChargingHomeSettlements>>(async (query, signal) => {
    const result = await read({...query,subscription}, signal);
    return 'data' in result && result.data.subscriptionId !== subscription ? {error:'unavailable'} : result;
  }, [read,subscription]);
  const {query,value,loadPage} = useChargingPage(account,readSubscription,true);
  const text = {color:theme.text};
  const accent = {color:theme.accent};
  const nextCursor = value && 'data' in value ? value.data.nextCursor : null;
  return <View style={{gap:8}}>
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Beräknat hemunderlag</Text>
    <Pressable accessibilityRole="button" style={action} onPress={back}><Text style={accent}>Stäng hemunderlaget</Text></Pressable>
    {!value ? <ActivityIndicator accessibilityLabel="Hämtar hemunderlaget" color={theme.accent} /> : 'error' in value ? <>
      <Text accessibilityRole="alert" style={text}>{homeSettlementErrors[value.error]}</Text>
      {value.error === 'unavailable' && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage(query?.cursor)}>
        <Text style={accent}>Försök hämta hemunderlaget igen</Text>
      </Pressable>}
    </> : <>
      {value.data.items.length ? value.data.items.map(({month,reimbursement,surcharge}) => <View key={month} style={{gap:4}}>
        <Text accessibilityRole="header" style={[text,{fontWeight:'600'}]}>{month}</Text>
        <Text style={text}>Beräknad hemmaersättning {formatChargingFleetAmount(reimbursement.amountIncludingVatMinor)} inkl. moms</Text>
        {reimbursement.energyWh !== undefined && <Text style={text}>Energi {formatChargingFleetEnergy(reimbursement.energyWh)}</Text>}
        {surcharge.status === 'calculated' ? <Text style={text}>
          Beräknat energitillägg {formatChargingFleetAmount(surcharge.amountExcludingVatMinor)} exkl. moms · {formatChargingFleetAmount(surcharge.amountIncludingVatMinor)} inkl. moms
        </Text> : <Text style={text}>{surcharge.status === 'pending' ? 'Energitillägget beräknas.' : 'Energitillägg är inte tillämpligt.'}</Text>}
      </View>) : <Text style={text}>Inget beräknat hemunderlag kan visas för abonnemanget.</Text>}
      {nextCursor && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage(nextCursor)}>
        <Text style={accent}>Visa äldre hemunderlag</Text>
      </Pressable>}
      {query?.cursor && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage()}>
        <Text style={accent}>Visa nyaste hemunderlaget</Text>
      </Pressable>}
    </>}
  </View>;
}

export function ChargingPanel({theme,read,readOrders,readVehicles,readFleetCosts,readFleetVehicleCosts,readHomeSettlements,openSession,openOrder}: {
  theme:MobileBrand['theme']; read:ChargingRead; readOrders:ChargingOrdersRead;
  readVehicles:ChargingVehiclesRead; readFleetCosts:ChargingFleetCostsRead; readFleetVehicleCosts:ChargingFleetVehicleCostsRead;
  readHomeSettlements:ChargingHomeSettlementsRead;
  openSession?: (reference: string) => void; openOrder?: (reference: string) => void;
}) {
  const [request,setRequest] = useState<OverviewRequest>({selection:{}});
  const [result,setResult] = useState<{request:OverviewRequest; value:Awaited<ReturnType<ChargingRead>>} | null>(null);
  const [webError,setWebError] = useState(false);
  const [homeSettlement,setHomeSettlement] = useState<{request:OverviewRequest; subscription:string} | null>(null);
  const {selection} = request;
  const selectOverview = (next:ChargingSelection) => setRequest({selection:next});
  const scopedReads = useMemo(() => {
    // A reply from an older request must never change the account now shown.
    const recheck = (account:string) => setRequest(current => current === request ? {selection:{account},accessChanged:true} : current);
    return {
      orders:recheckOnAccessChange(readOrders,recheck),
      vehicles:recheckOnAccessChange(readVehicles,recheck),
      fleetCosts:recheckOnAccessChange(readFleetCosts,recheck),
      fleetVehicleCosts:recheckOnAccessChange(readFleetVehicleCosts,recheck),
      homeSettlements:recheckOnAccessChange(readHomeSettlements,recheck),
    };
  }, [request,readOrders,readVehicles,readFleetCosts,readFleetVehicleCosts,readHomeSettlements]);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult({request,value:{error:'unavailable'}});
    },15000);
    void read(request.selection,controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({request,value});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({request,value:{error:'unavailable'}});
    }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  },[read,request]);

  const openWeb = async () => {
    setWebError(false);
    try {
      await Linking.openURL(chargingWebUrl(customerWebOrigin));
    } catch { setWebError(true); }
  };
  if (result?.request !== request) return <ActivityIndicator accessibilityLabel="Hämtar laddningen" color={theme.accent} />;
  const value = result.value;
  const text = {color:theme.text};
  if ('error' in value) {
    const otherAccounts = value.error === 'denied' && selection.account !== undefined;
    const invalidHistory = value.error === 'invalid_cursor';
    const retrySelection = invalidHistory ? {account:selection.account} : value.error === 'unavailable' ? selection : {};
    return <View style={{gap:8}}>
      <Text accessibilityRole="alert" style={text}>{value.error === 'link' ? 'Koppla ditt befintliga laddkonto i Mina sidor.'
        : value.error === 'denied' ? 'Du har inte åtkomst till det här laddkontot.'
        : invalidHistory ? 'Laddhistoriken har ändrats. Börja från första sidan.' : 'Laddningen kan inte hämtas just nu.'}</Text>
      {(value.error === 'link' || value.error === 'denied') && <Pressable accessibilityRole="link" style={action} onPress={() => void openWeb()}>
        <Text style={{color:theme.accent}}>{value.error === 'link' ? 'Koppla ditt laddkonto' : 'Öppna Laddning på webben'}</Text>
      </Pressable>}
      <Pressable accessibilityRole="button" style={action} onPress={() => selectOverview(retrySelection)}>
        <Text style={{color:theme.accent}}>{otherAccounts ? 'Visa andra laddkonton' : invalidHistory ? 'Visa första sidan av laddhistoriken' : 'Försök igen'}</Text>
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
    {request.accessChanged && <Text accessibilityRole="alert" style={text}>Åtkomsten till laddfunktionen ändrades. Laddkontot har lästs om.</Text>}
    {overview.accounts.length > 1 && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={text}>Laddkonton</Text>
      {overview.accounts.map(item => <Pressable key={item.id} accessibilityRole="button" style={action}
        accessibilityState={{selected:item.id === overview.accountId}} onPress={() => selectOverview({account:item.id})}>
        <Text style={{color:item.id === overview.accountId ? theme.accent : theme.text}}>{item.name}</Text>
      </Pressable>)}
    </View>}
    <ChargingVehiclesPanel key={`vehicles:${overview.accountId}`} account={overview.accountId} theme={theme} vehicles={overview.vehicles}
      hasMore={overview.vehiclesHasMore} read={scopedReads.vehicles} />
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Abonnemang</Text>
    {overview.subscriptions.length ? overview.subscriptions.map(subscription => {
      const { cancellation } = subscription;
      const plate = plates.get(subscription.vehicleId);
      return <View style={{gap:6}} key={subscription.id}>
        <Text style={text}>
          {plate ?? 'Laddabonnemang'} · {chargingSubscriptionLabel(subscription.contract, subscription.billing)}
          {!cancellation?.confirmedEndAt && ` · till ${formatCustomerDate(subscription.endsAt)}`}
        </Text>
        {cancellation && <View style={{gap:4}}>
          <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Uppsägning</Text>
          <Text style={text}>{chargingCancellationLabel(cancellation.status)}</Text>
          {cancellation.requestedAt && <Text style={text}>Begäran registrerad {formatCustomerDateTime(cancellation.requestedAt)}</Text>}
          {cancellation.requestedEndAt && <Text style={text}>Begärt slutdatum {formatCustomerDate(cancellation.requestedEndAt)}</Text>}
          {cancellation.confirmedEndAt && <Text style={text}>Bekräftat slutdatum {formatCustomerDate(cancellation.confirmedEndAt)}</Text>}
        </View>}
        {subscription.homeSettlementAvailable === true && (homeSettlement?.request === request && homeSettlement.subscription === subscription.id ?
          <HomeSettlementPanel key={`${overview.accountId}:${subscription.id}`} account={overview.accountId}
            subscription={subscription.id} theme={theme} read={scopedReads.homeSettlements} back={() => setHomeSettlement(null)} />
          : <Pressable accessibilityRole="button" style={action} onPress={() => setHomeSettlement({request,subscription:subscription.id})}
            accessibilityLabel={plate ? `Visa beräknat hemunderlag för ${plate}` : undefined}>
            <Text style={{color:theme.accent}}>Visa beräknat hemunderlag</Text>
          </Pressable>)}
      </View>;
    }) : <Text style={text}>Inga abonnemang på kontot.</Text>}
    {active && active.items.length > 0 && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Aktuell laddning</Text>
      {active.items.map(session => sessionRow(session, session.plate))}
      {active.hasMore && <Text style={text}>Fler aktuella laddningar finns.</Text>}
      <Pressable accessibilityRole="button" style={action} onPress={() => selectOverview({account:overview.accountId,cursor:selection.cursor})}>
        <Text style={{color:theme.accent}}>Uppdatera laddning</Text>
      </Pressable>
    </View>}
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Laddhistorik</Text>
    {history.length ? history.map(session => sessionRow(session,plates.get(session.vehicleId),session.energyWh)) : <Text style={text}>{historyEmpty}</Text>}
    {overview.page.nextCursor && <Pressable accessibilityRole="button" style={action}
      onPress={() => selectOverview({account:overview.accountId,cursor:overview.page.nextCursor ?? undefined})}>
      <Text style={{color:theme.accent}}>Visa äldre laddningar</Text>
    </Pressable>}
    <ChargingOrdersPanel key={overview.accountId} account={overview.accountId} theme={theme} read={scopedReads.orders} openOrder={openOrder} />
    {account?.canReadRoamingCostPeriods === true && <ChargingFleetCostsPanel key={`costs:${overview.accountId}`}
      account={overview.accountId} theme={theme} read={scopedReads.fleetCosts} readVehicleCosts={scopedReads.fleetVehicleCosts} />}
  </View>;
}
