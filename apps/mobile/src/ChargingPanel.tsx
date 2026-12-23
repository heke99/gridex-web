import {EnergyEditor,BatteryEditor,confirmDraftLoss} from './EnergyEditor';
import type {PlanCall} from '../../../packages/mobile-foundation/src/energyPlan';
import React, { useCallback, useEffect, useState } from 'react';
import { useAndroidBack } from './useAndroidBack';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import {
  formatChargingSession, chargingCancellationLabel, chargingSessionLabels, chargingSubscriptionLabel, homeSurchargeBasis, formatChargingFleetAmount, formatChargingFleetEnergy,
  isActiveChargingSession, isChargingOverviewId, type ChargingHomeSettlements, type ChargingOverview,
} from '../../../packages/mobile-foundation/src/chargingOverview';
import { chargingSessionTime, formatCustomerDate, formatCustomerDateTime } from '../../../packages/mobile-foundation/src/customerDate';
import { customerWebOrigin } from './accountClient';
import { ChargingOrdersPanel, type ChargingOrdersRead } from './ChargingOrdersPanel';
import { ChargingFleetCostsPanel, ChargingVehiclesPanel, type ChargingFleetCostsRead, type ChargingFleetVehicleCostsRead,
  type ChargingFleetUnassignedCostsRead, type ChargingVehiclesRead } from './ChargingFleetPanels';
import { chargingWebUrl } from './customerEndpoint';
import { useChargingPage, type ChargingPageRead } from './useChargingPage';

export type ChargingReadError = 'link' | 'denied' | 'unavailable';
export type ChargingRead = (query: {account?:string; cursor?:string}, signal:AbortSignal) =>
  Promise<{ data:ChargingOverview } | { error:ChargingReadError | 'invalid_cursor' }>;
export type ChargingHomeSettlementsRead = (query: {account:string; subscription:string; cursor?:string}, signal:AbortSignal) =>
  ReturnType<ChargingPageRead<ChargingHomeSettlements>>;

const action = {minHeight:48,justifyContent:'center' as const};
const homeSettlementErrors: Record<ChargingReadError, string> = {
  link:'Koppla ditt laddkonto för att se hemunderlaget.',
  denied:'Du har inte åtkomst till hemunderlaget för det här abonnemanget.',
  unavailable:'Hemunderlaget kan inte hämtas just nu.',
};

function HomeSettlementPanel({account,subscription,theme,read,back}: {
  account:string; subscription:string; theme:MobileBrand['theme']; read:ChargingHomeSettlementsRead; back:() => void;
}) {
  useAndroidBack(back);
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
        {homeSurchargeBasis(surcharge) && <Text style={text}>{homeSurchargeBasis(surcharge)}</Text>}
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

export function ChargingPanel({optimizerOnly = false,fixedAccount,webOrigin=customerWebOrigin,modules,planEnergy,theme,read,readOrders,readVehicles,readFleetCosts,readFleetVehicleCosts,readFleetUnassignedCosts,
  readHomeSettlements,openSession,openOrder}: {
  optimizerOnly?:boolean;
  fixedAccount?:string;
  webOrigin?:string;
  modules?:import('../../../packages/mobile-foundation/src/mobileConfig').ChargingModules;
  planEnergy?:PlanCall; theme:MobileBrand['theme']; read:ChargingRead; readOrders:ChargingOrdersRead;
  readVehicles:ChargingVehiclesRead; readFleetCosts:ChargingFleetCostsRead; readFleetVehicleCosts:ChargingFleetVehicleCostsRead;
  readFleetUnassignedCosts:ChargingFleetUnassignedCostsRead;
  readHomeSettlements:ChargingHomeSettlementsRead;
  openSession?: (reference: string) => void; openOrder?: (reference: string) => void;
}) {
  const [showTerms,setShowTerms] = useState(false);
  const [selection,setSelection] = useState<{account?:string; cursor?:string}>({});
  const [draftDirty,setDraftDirty]=useState(false);
  const [unassignedRecheck,setUnassignedRecheck] = useState<typeof selection | null>(null);
  const [revision,setRevision] = useState(0);
  const [result,setResult] = useState<{key:string; value:Awaited<ReturnType<ChargingRead>>} | null>(null);
  const [webError,setWebError] = useState(false);
  const [homeSettlement,setHomeSettlement] = useState<string | null>(null);
  const key = JSON.stringify([fixedAccount,selection,revision]);
  const invalidCompany = fixedAccount !== undefined && !isChargingOverviewId(fixedAccount);
  const selectOverview = (next: typeof selection) => confirmDraftLoss(draftDirty,()=>{
    setHomeSettlement(null);
    setSelection(next);
    setRevision(previous=>previous+1);
  });
  const readScopedUnassignedCosts = useCallback<ChargingFleetUnassignedCostsRead>(async (query,signal) => {
    const result = await readFleetUnassignedCosts(query,signal);
    if (!signal.aborted && 'error' in result && (result.error === 'denied' || result.error === 'link')) {
      const next = {account:query.account};
      setHomeSettlement(null);
      setUnassignedRecheck(next);
      setSelection(current => current === selection ? next : current);
    }
    return result;
  },[readFleetUnassignedCosts,selection]);
  useEffect(() => {
    if (invalidCompany) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult({key,value:{error:'unavailable'}});
    },15000);
    const query = fixedAccount ? {...selection,account:fixedAccount} : selection;
    void read(query,controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (fixedAccount && 'data' in value && (value.data.accountId !== fixedAccount ||
        !value.data.accounts.some(item => item.id === fixedAccount && item.kind === 'business'))) {
        setResult({key,value:{error:'denied'}});
      } else setResult({key,value});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({key,value:{error:'unavailable'}});
    }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  },[fixedAccount,invalidCompany,key,read,selection]);

  const openWeb = async () => {
    setWebError(false);
    try {
      const url = new URL(chargingWebUrl(webOrigin));
      if (fixedAccount) url.pathname = '/konto';
      await Linking.openURL(url.href);
    } catch { setWebError(true); }
  };
  if (invalidCompany) return <Text accessibilityRole="alert" style={{color:theme.text}}>Laddkontot saknas i företagets inställningar. Kontakta kundservice.</Text>;
  if (result?.key !== key) return <ActivityIndicator accessibilityLabel="Hämtar laddningen" color={theme.accent} />;
  const value = result.value;
  const text = {color:theme.text};
  if ('error' in value) {
    const otherAccounts = !fixedAccount && value.error === 'denied' && selection.account !== undefined;
    const invalidHistory = value.error === 'invalid_cursor';
    const retrySelection = invalidHistory ? {account:selection.account} : value.error === 'unavailable' ? selection : {};
    return <View style={{gap:8}}>
      <Text accessibilityRole="alert" style={text}>{fixedAccount && (value.error === 'link' || value.error === 'denied')
        ? 'Kontrollera att du har loggat in med rätt konto. Kontakta företagets kundservice om du saknar åtkomst.'
        : value.error === 'link' ? 'Koppla ditt befintliga laddkonto i Mina sidor.'
        : value.error === 'denied' ? 'Du har inte åtkomst till det här laddkontot.'
        : invalidHistory ? 'Laddhistoriken har ändrats. Börja från första sidan.' : 'Laddningen kan inte hämtas just nu.'}</Text>
      {(value.error === 'link' || value.error === 'denied') && <Pressable accessibilityRole="link" style={action} onPress={() => void openWeb()}>
        <Text style={{color:theme.accent}}>{fixedAccount ? 'Kontrollera företagskontot' : value.error === 'link' ? 'Koppla ditt laddkonto' : 'Öppna Laddning på webben'}</Text>
      </Pressable>}
      <Pressable accessibilityRole="button" style={action} onPress={() => {selectOverview(retrySelection);}}>
        <Text style={{color:theme.accent}}>{otherAccounts ? 'Visa andra laddkonton' : invalidHistory ? 'Visa första sidan av laddhistoriken' : 'Försök igen'}</Text>
      </Pressable>
      {webError && <Text accessibilityRole="alert" style={text}>{fixedAccount ? 'Företagskontot kunde inte öppnas.' : 'Mina sidor kunde inte öppnas.'}</Text>}
    </View>;
  }

  const overview = value.data;
  const plates = new Map(overview.vehicles.map(vehicle => [vehicle.id,vehicle.plate]));
  const account = overview.accounts.find(item => item.id === overview.accountId);
  const pageButton=(label:string,cursor?:string)=><Pressable accessibilityRole="button" style={action}
    onPress={()=>selectOverview({account:overview.accountId,cursor})}><Text style={{color:theme.accent}}>{label}</Text></Pressable>;
  const canPlan = optimizerOnly
    ? modules?.planning === true && (account?.energyAccess === 'plan' || account?.energyAccess === 'next')
    : (modules?.planning ?? (process.env.EXPO_PUBLIC_GRIDEX_PLAN_PILOT==='true')) && account?.energyAccess !== 'none';
  const planningControls = <>
    {!fixedAccount && overview.accounts.length > 1 && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={text}>Laddkonton</Text>
      {overview.accounts.map(item => <Pressable key={item.id} accessibilityRole="button" style={action}
        accessibilityState={{selected:item.id === overview.accountId}} onPress={() => selectOverview({account:item.id})}>
        <Text style={{color:item.id === overview.accountId ? theme.accent : theme.text}}>{item.name}</Text>
      </Pressable>)}
    </View>}
    {!optimizerOnly && (modules?.battery ?? (process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PREVIEW==='true')) && (!account?.energyAccess||account.energyAccess==='plan') && planEnergy &&
      <BatteryEditor key={'battery'+overview.accountId} account={overview.accountId} theme={theme} call={planEnergy}/>}
    {selection.cursor && pageButton('Tillbaka till första sidan')}
    {overview.vehicleCursor && pageButton('Visa nästa sida med bilar',overview.vehicleCursor)}
    {canPlan && planEnergy && overview.vehicles.length>0 &&
      <EnergyEditor onDirty={setDraftDirty} family={!optimizerOnly && account?.kind==='personal'&&(modules?.family ?? (process.env.EXPO_PUBLIC_GRIDEX_FAMILY_DEPARTURES==='true'))} nextOnly={account?.energyAccess==='next'} key={overview.accountId} account={overview.accountId} theme={theme} call={planEnergy} cars={overview.vehicles}/>}
  </>;
  if (optimizerOnly) return <View style={{gap:12}}>
    {planningControls}
    {!canPlan ? <Text accessibilityRole="alert" style={text}>Laddplanering är inte aktiverad för det här kontot.</Text>
      : !overview.vehicles.length && <Text style={text}>Det finns inga bilar att visa på den här sidan.</Text>}
  </View>;
  const active = overview.activeSessions;
  const activeIds = new Set(active?.items.map(session => session.id));
  const history = active ? overview.sessions.filter(session => !isActiveChargingSession(session.status) && !activeIds.has(session.id)) : overview.sessions;
  const historyEmpty = active && (selection.cursor || overview.page.hasMore) ? 'Inga avslutade laddningar på den här sidan.'
    : active && (active.items.length || overview.sessions.length) ? 'Inga avslutade laddningar ännu.' : 'Inga laddningar ännu.';
  const sessionRow = (session: {id:string; createdAt:string; status:string; energyWh?:number|null; costIncludingVatMinor?:number|null}, plate?:string|null) => {
    const label = [chargingSessionTime(session.createdAt,session.id),plate,chargingSessionLabels[session.status] ?? 'Status saknas',
      formatChargingSession(session)
    ].filter(Boolean).join(' · ');
    return openSession ? <Pressable key={session.id} accessibilityRole="button" style={action} onPress={() => openSession(session.id)}>
      <Text style={{color:theme.accent}}>{label}</Text>
    </Pressable> : <Text style={text} key={session.id}>{label}</Text>;
  };
  return <View style={{gap:12}}>
    {modules?.product && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={text}>{modules.product.name}</Text>
      <Text style={text}>{(modules.product.monthlyOre/100).toFixed(2).replace('.',',')} kr/månad inklusive moms</Text>
      <Text style={text}>Villkorsversion {modules.product.terms} · Endast prisinformation. Beställning är stängd.</Text>
      <Pressable accessibilityRole="button" accessibilityState={{expanded:showTerms}} style={action} onPress={()=>setShowTerms(value=>!value)}>
        <Text style={{color:theme.accent}}>{showTerms ? 'Dölj villkor' : 'Läs laddvillkoren'}</Text>
      </Pressable>
      {showTerms && <Text selectable style={text}>{modules.product.termsText}</Text>}
    </View>}
    {unassignedRecheck === selection && <Text accessibilityRole="alert" style={text}>Åtkomsten till laddfunktionen ändrades. Laddkontot har lästs om.</Text>}
    {planningControls}
    <ChargingVehiclesPanel key={`vehicles:${overview.accountId}`} account={overview.accountId} theme={theme} vehicles={overview.vehicles}
      hasMore={overview.vehiclesHasMore} read={readVehicles} />
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Abonnemang</Text>
    {overview.subscriptions.length>0 && account?.kind==='personal' &&
      <Text selectable style={text}>För uppsägning, öppna Mina abonnemang i laddportalen eller kontakta support@gridex.se.</Text>}
    {overview.subscriptionCursor && pageButton('Visa fler abonnemang',overview.subscriptionCursor)}
    {overview.subscriptions.length ? overview.subscriptions.map(subscription => {
      const { cancellation } = subscription;
      const plate = subscription.plate ?? plates.get(subscription.vehicleId);
      return <View style={{gap:6}} key={subscription.id}>
        <Text style={text}>
          {plate ?? 'Laddabonnemang'} · {chargingSubscriptionLabel(subscription.contract, subscription.billing, subscription.withdrawalState)}
          {!subscription.withdrawalState && !cancellation?.confirmedEndAt && ` · betalperiod till ${formatCustomerDate(subscription.endsAt)}`}
        </Text>
        {cancellation && <View style={{gap:4}}>
          <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Uppsägning</Text>
          <Text style={text}>{chargingCancellationLabel(cancellation.status)}</Text>
          {cancellation.requestedAt && <Text style={text}>Begäran registrerad {formatCustomerDateTime(cancellation.requestedAt)}</Text>}
          {cancellation.requestedEndAt && <Text style={text}>Begärt slutdatum {formatCustomerDateTime(cancellation.requestedEndAt)}</Text>}
          {cancellation.confirmedEndAt && <Text style={text}>Bekräftat slutdatum {formatCustomerDateTime(cancellation.confirmedEndAt)}</Text>}
        </View>}
        {subscription.homeSettlementAvailable === true && (homeSettlement === subscription.id ?
          <HomeSettlementPanel key={`${overview.accountId}:${subscription.id}`} account={overview.accountId}
            subscription={subscription.id} theme={theme} read={readHomeSettlements} back={() => setHomeSettlement(null)} />
          : <Pressable accessibilityRole="button" style={action} onPress={() => setHomeSettlement(subscription.id)}
            accessibilityLabel={plate ? `Visa beräknat hemunderlag för ${plate}` : undefined}>
            <Text style={{color:theme.accent}}>Visa beräknat hemunderlag</Text>
          </Pressable>)}
      </View>;
    }) : <Text style={text}>Inga abonnemang på kontot.</Text>}
    {active && active.items.length > 0 && <View style={{gap:6}}>
      <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Aktuell laddning</Text>
      {active.items.map(session => sessionRow(session, session.plate))}
      {overview.activeCursor && pageButton('Visa fler aktuella laddningar',overview.activeCursor)}
      {active.hasMore && <Text style={text}>Fler aktuella laddningar finns.</Text>}
      <Pressable accessibilityRole="button" style={action} onPress={() => {
        selectOverview({account:overview.accountId,cursor:selection.cursor});

      }}>
        <Text style={{color:theme.accent}}>Uppdatera laddning</Text>
      </Pressable>
    </View>}
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Laddhistorik</Text>
    {history.length ? history.map(session => sessionRow(session,plates.get(session.vehicleId))) : <Text style={text}>{historyEmpty}</Text>}
    {overview.page.nextCursor && <Pressable accessibilityRole="button" style={action}
      onPress={() => selectOverview({account:overview.accountId,cursor:overview.page.nextCursor ?? undefined})}>
      <Text style={{color:theme.accent}}>Visa äldre laddningar</Text>
    </Pressable>}
    <ChargingOrdersPanel key={'orders:'+overview.accountId} account={overview.accountId} theme={theme} read={readOrders} openOrder={openOrder} />
    {account?.canReadRoamingCostPeriods === true && <ChargingFleetCostsPanel key={`costs:${overview.accountId}`}
      account={overview.accountId} theme={theme} read={readFleetCosts}
      readVehicleCosts={readFleetVehicleCosts} readUnassignedCosts={readScopedUnassignedCosts} />}
  </View>;
}
