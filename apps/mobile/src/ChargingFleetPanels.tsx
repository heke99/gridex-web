import React, { useCallback, useState } from 'react';
import { useAndroidBack } from './useAndroidBack';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import {
  formatChargingFleetAmount, formatChargingFleetEnergy, formatChargingFleetRate, type ChargingFleetCosts, type ChargingFleetVehicleCosts,
  type ChargingFleetUnassignedCosts, type ChargingVehicles,
} from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate, formatCustomerDateTime } from '../../../packages/mobile-foundation/src/customerDate';
import type { ChargingReadError } from './ChargingPanel';
import { useChargingPage, type ChargingPageRead } from './useChargingPage';

type Theme = MobileBrand['theme'];
type Vehicle = ChargingVehicles['items'][number];
type FleetPage<T> = { accountId: string; items: T[]; nextCursor: string | null };
export type ChargingVehiclesRead = ChargingPageRead<ChargingVehicles>;
export type ChargingFleetCostsRead = ChargingPageRead<ChargingFleetCosts>;
export type ChargingFleetVehicleCostsRead = (query: { account:string; month:string; cursor?:string }, signal:AbortSignal) =>
  ReturnType<ChargingPageRead<ChargingFleetVehicleCosts>>;
export type ChargingFleetUnassignedCostsRead = (query: {account:string; month:string; cursor?:string}, signal:AbortSignal) =>
  ReturnType<ChargingPageRead<ChargingFleetUnassignedCosts>>;

const action = { minHeight: 48, justifyContent: 'center' as const };
const messages: Record<ChargingReadError, string> = {
  link: 'Koppla ditt laddkonto för att se uppgifterna.',
  denied: 'Du har inte åtkomst till de här uppgifterna för laddkontot.',
  unavailable: 'Uppgifterna kan inte hämtas just nu.',
};

function FleetPager<T>({ account, theme, read, labels, preview, renderItems, renderDetail, startsOpen }: {
  account: string;
  theme: Theme;
  read: ChargingPageRead<FleetPage<T>>;
  labels: { open: string; loading: string; empty: string; next: string; first: string; heading?: string };
  preview?: React.ReactNode;
  renderItems: (items: T[]) => React.ReactNode;
  renderDetail?: (reload: () => void) => React.ReactElement;
  startsOpen?: boolean;
}) {
  const { query, value, loadPage } = useChargingPage(account, read, startsOpen);
  const accent = { color: theme.accent };
  const text = { color: theme.text };
  const showFirst = () => loadPage();
  if (renderDetail) return renderDetail(() => loadPage(query?.cursor));
  if (!query) return <View style={{ gap: 8 }}>
    {preview}
    <Pressable accessibilityRole="button" style={action} onPress={showFirst}><Text style={accent}>{labels.open}</Text></Pressable>
  </View>;
  if (!value) return <ActivityIndicator accessibilityLabel={labels.loading} color={theme.accent} />;
  if ('error' in value) return <View style={{ gap: 8 }}>
    <Text accessibilityRole="alert" style={text}>{messages[value.error]}</Text>
    {value.error === 'unavailable' && <>
      <Pressable accessibilityRole="button" style={action} onPress={startsOpen ? () => loadPage(query.cursor) : showFirst}>
        <Text style={accent}>Försök hämta uppgifterna igen</Text>
      </Pressable>
      {startsOpen && query.cursor && <Pressable accessibilityRole="button" style={action} onPress={showFirst}>
        <Text style={accent}>{labels.first}</Text>
      </Pressable>}
    </>}
  </View>;

  const { items, nextCursor } = value.data;
  return <View style={{ gap: 8 }}>
    {labels.heading && <Text accessibilityRole="header" style={[text, { fontWeight: '700' }]}>{labels.heading}</Text>}
    {items.length > 0 ? renderItems(items) : <Text style={text}>{labels.empty}</Text>}
    {nextCursor && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage(nextCursor)}>
      <Text style={accent}>{labels.next}</Text>
    </Pressable>}
    {query.cursor && <Pressable accessibilityRole="button" style={action} onPress={showFirst}><Text style={accent}>{labels.first}</Text></Pressable>}
  </View>;
}

function vehicleRows(vehicles: Vehicle[], theme: Theme) {
  return vehicles.map(vehicle => <Text style={{ color: theme.text }} key={vehicle.id}>
    {vehicle.plate} · {vehicle.verified ? 'Verifierad' : 'Väntar på verifiering'}
  </Text>);
}

export function ChargingVehiclesPanel({ account, theme, vehicles, hasMore, read }: {
  account: string;
  theme: Theme;
  vehicles: Vehicle[];
  hasMore?: boolean;
  read: ChargingVehiclesRead;
}) {
  const empty = 'Inga bilar på kontot.';
  const text = { color: theme.text };
  const preview = vehicles.length ? vehicleRows(vehicles, theme) : <Text style={text}>{empty}</Text>;
  return <>
    <Text accessibilityRole="header" style={[text, { fontWeight: '700' }]}>Bilar</Text>
    {hasMore === true ? <FleetPager account={account} theme={theme} read={read} preview={preview}
      labels={{ empty, open: 'Visa alla bilar', loading: 'Hämtar fordonslistan', next: 'Visa fler bilar', first: 'Visa första sidan med bilar' }}
      renderItems={items => vehicleRows(items, theme)} /> : preview}
  </>;
}

function VehicleCostTotals({ totals, theme }: { totals: ChargingFleetVehicleCosts['unassigned']; theme: Theme }) {
  const text = { color: theme.text };
  const weighted = totals.weightedPublicCostExcludingVatMinorPerKwh;
  return <>
    <Text style={text}>{totals.documentCount} underlag · {formatChargingFleetEnergy(totals.publicEnergyWh)}</Text>
    <Text style={text}>{formatChargingFleetAmount(totals.publicCostExcludingVatMinor)} exkl. moms</Text>
    <Text style={text}>{weighted === null ? 'Vägt snittpris saknas' : `Vägt snittpris ${formatChargingFleetAmount(weighted)}/kWh exkl. moms`}</Text>
  </>;
}

function FleetUnassignedCosts({account,month,theme,read,back}: {
  account:string; month:string; theme:Theme; read:ChargingFleetUnassignedCostsRead; back:() => void;
}) {
  useAndroidBack(back);
  const readPeriod = useCallback<ChargingPageRead<ChargingFleetUnassignedCosts>>(async (query,signal) => {
    const result = await read({...query,month},signal);
    return 'data' in result && result.data.month !== month ? {error:'unavailable'} : result;
  },[month,read]);
  const text = {color:theme.text};
  return <View style={{gap:8}}>
    <Pressable accessibilityRole="button" style={action} onPress={back}>
      <Text style={{color:theme.accent}}>Tillbaka till fordonsfördelningen</Text>
    </Pressable>
    <Text accessibilityRole="header" style={[text,{fontWeight:'700'}]}>Laddposter utan fordonskoppling {month}</Text>
    <FleetPager account={account} theme={theme} read={readPeriod} startsOpen
      labels={{open:'Visa poster utan fordonskoppling',loading:'Hämtar laddposterna',empty:'Inga laddposter saknar fordonskoppling i perioden.',
        next:'Visa fler poster',first:'Visa första sidan med laddposter'}}
      renderItems={items => items.map(item => <View key={item.evidenceId} style={{gap:4}}>
        <Text style={[text,{fontWeight:'600'}]}>
          {formatCustomerDateTime(new Date(Number(item.startsAt)).toISOString())}
          {' – '}{formatCustomerDateTime(new Date(Number(item.endsAt)).toISOString())}
        </Text>
        <Text style={text}>{formatChargingFleetEnergy(item.energyWh)} · {formatChargingFleetAmount(item.publicCostExcludingVatMinor)} exkl. moms</Text>
        <Text style={text}>Underlag {item.evidenceId} · revision {item.revision}</Text>
      </View>)} />
  </View>;
}

function FleetVehicleCosts({ account, month, theme, read, readUnassigned, back }: {
  account: string; month: string; theme: Theme; read: ChargingFleetVehicleCostsRead;
  readUnassigned: ChargingFleetUnassignedCostsRead; back: () => void;
}) {
  useAndroidBack(back);
  const [unassignedOpen,setUnassignedOpen] = useState(false);
  const readPeriod = useCallback<ChargingPageRead<ChargingFleetVehicleCosts>>(async (query, signal) => {
    const result = await read({ ...query, month }, signal);
    return 'data' in result && result.data.month !== month ? { error: 'unavailable' } : result;
  }, [month, read]);
  const { query, value, loadPage } = useChargingPage(account, readPeriod, true);
  const text = { color: theme.text };
  const accent = { color: theme.accent };
  if (unassignedOpen) return <FleetUnassignedCosts account={account} month={month} theme={theme} read={readUnassigned}
    back={() => {setUnassignedOpen(false); loadPage(query?.cursor);}} />;
  return <View style={{ gap: 8 }}>
    <Pressable accessibilityRole="button" style={action} onPress={back}><Text style={accent}>Tillbaka till kostnadsperioderna</Text></Pressable>
    <Text accessibilityRole="header" style={[text, { fontWeight: '700' }]}>Fordonsfördelning {month}</Text>
    {!value ? <ActivityIndicator accessibilityLabel="Hämtar fordonsfördelningen" color={theme.accent} /> : 'error' in value ? <>
      <Text accessibilityRole="alert" style={text}>{messages[value.error]}</Text>
      {value.error === 'unavailable' && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage()}>
        <Text style={accent}>Försök hämta fordonsfördelningen igen</Text>
      </Pressable>}
    </> : <>
      <Text accessibilityRole="header" style={[text, { fontWeight: '600' }]}>Oallokerat</Text>
      <VehicleCostTotals totals={value.data.unassigned} theme={theme} />
      {value.data.unassignedItemsAvailable === true && <Pressable accessibilityRole="button" style={action} onPress={() => setUnassignedOpen(true)}>
        <Text style={accent}>Visa poster utan fordonskoppling</Text>
      </Pressable>}
      {value.data.items.length ? value.data.items.map(vehicle => <View key={vehicle.vehicleId} style={{ gap: 4 }}>
        <Text style={[text, { fontWeight: '600' }]}>{vehicle.plate ?? `Registreringsnummer saknas · Fordon ${vehicle.vehicleId}`}</Text>
        <VehicleCostTotals totals={vehicle} theme={theme} />
      </View>) : <Text style={text}>Inga fordon att visa för perioden.</Text>}
      {value.data.nextCursor && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage(value.data.nextCursor ?? undefined)}>
        <Text style={accent}>Visa fler fordon</Text>
      </Pressable>}
      {query?.cursor && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage()}>
        <Text style={accent}>Visa första sidan med fordon</Text>
      </Pressable>}
    </>}
  </View>;
}

export function ChargingFleetCostsPanel({ account, theme, read, readVehicleCosts, readUnassignedCosts }: {
  account: string; theme: Theme; read: ChargingFleetCostsRead; readVehicleCosts: ChargingFleetVehicleCostsRead;
  readUnassignedCosts: ChargingFleetUnassignedCostsRead;
}) {
  const [selection, setSelection] = useState<{ account:string; month:string } | null>(null);
  if (selection && selection.account !== account) setSelection(null);
  const selectedMonth = selection?.account === account ? selection.month : null;
  const text = { color: theme.text };
  return <FleetPager account={account} theme={theme} read={read}
    renderDetail={selectedMonth ? reload => <FleetVehicleCosts key={`${account}:${selectedMonth}`} account={account}
      month={selectedMonth} theme={theme} read={readVehicleCosts} readUnassigned={readUnassignedCosts}
      back={() => { setSelection(null); reload(); }} /> : undefined}
    labels={{ heading: 'Avslutade perioder för publik laddning', open: 'Visa flottkostnader', loading: 'Hämtar kostnadsperioderna',
      empty: 'Inga avslutade kostnadsperioder på laddkontot.', next: 'Visa äldre perioder', first: 'Visa nyaste kostnadsperioderna' }}
    renderItems={items => items.map(period => <View key={period.month} style={{ gap: 4 }}>
      <Text style={[text, { fontWeight: '600' }]}>{period.month}</Text>
      <Text style={text}>Stängd {formatCustomerDate(period.closedAt)} · {period.documentCount} underlag</Text>
      <Text style={text}>{formatChargingFleetAmount(period.publicCostExcludingVatMinor)} exkl. moms · {formatChargingFleetEnergy(period.publicEnergyWh)}</Text>
      <Text style={text}>{period.publicEnergyWh === '0' ? 'Vägt snittpris saknas' : `Vägt snittpris ${formatChargingFleetRate(period)} exkl. moms`}</Text>
      {period.vehicleTotalsAvailable === true && <Pressable accessibilityRole="button" style={action}
        accessibilityLabel={`Visa fordonsfördelning för ${period.month}`} onPress={() => setSelection({ account, month: period.month })}>
        <Text style={{ color: theme.accent }}>Visa fordonsfördelning</Text>
      </Pressable>}
    </View>)} />;
}
