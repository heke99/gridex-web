import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import {
  formatChargingFleetAmount, formatChargingFleetEnergy, type ChargingFleetCosts, type ChargingVehicles,
} from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';
import type { ChargingReadError } from './ChargingPanel';
import { useChargingPage, type ChargingPageRead } from './useChargingPage';

type Theme = MobileBrand['theme'];
type Vehicle = ChargingVehicles['items'][number];
type FleetPage<T> = { accountId: string; items: T[]; nextCursor: string | null };
export type ChargingVehiclesRead = ChargingPageRead<ChargingVehicles>;
export type ChargingFleetCostsRead = ChargingPageRead<ChargingFleetCosts>;

const action = { minHeight: 48, justifyContent: 'center' as const };
const messages: Record<ChargingReadError, string> = {
  link: 'Koppla ditt laddkonto för att se uppgifterna.',
  denied: 'Du har inte åtkomst till de här uppgifterna för laddkontot.',
  unavailable: 'Uppgifterna kan inte hämtas just nu.',
};

function FleetPager<T>({ account, theme, read, labels, preview, renderItems }: {
  account: string;
  theme: Theme;
  read: ChargingPageRead<FleetPage<T>>;
  labels: { open: string; loading: string; empty: string; next: string; first: string; heading?: string };
  preview?: React.ReactNode;
  renderItems: (items: T[]) => React.ReactNode;
}) {
  const { query, value, loadPage } = useChargingPage(account, read);
  const accent = { color: theme.accent };
  const text = { color: theme.text };
  const showFirst = () => loadPage();
  if (!query) return <View style={{ gap: 8 }}>
    {preview}
    <Pressable accessibilityRole="button" style={action} onPress={showFirst}><Text style={accent}>{labels.open}</Text></Pressable>
  </View>;
  if (!value) return <ActivityIndicator accessibilityLabel={labels.loading} color={theme.accent} />;
  if ('error' in value) return <View style={{ gap: 8 }}>
    <Text accessibilityRole="alert" style={text}>{messages[value.error]}</Text>
    {value.error === 'unavailable' && <Pressable accessibilityRole="button" style={action} onPress={showFirst}>
      <Text style={accent}>Försök hämta uppgifterna igen</Text>
    </Pressable>}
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

export function ChargingFleetCostsPanel({ account, theme, read }: { account: string; theme: Theme; read: ChargingFleetCostsRead }) {
  const text = { color: theme.text };
  return <FleetPager account={account} theme={theme} read={read}
    labels={{ heading: 'Avslutade perioder för publik laddning', open: 'Visa flottkostnader', loading: 'Hämtar kostnadsperioderna',
      empty: 'Inga avslutade kostnadsperioder på laddkontot.', next: 'Visa äldre perioder', first: 'Visa nyaste kostnadsperioderna' }}
    renderItems={items => items.map(period => <View key={period.month} style={{ gap: 4 }}>
      <Text style={[text, { fontWeight: '600' }]}>{period.month}</Text>
      <Text style={text}>Stängd {formatCustomerDate(period.closedAt)} · {period.documentCount} underlag</Text>
      <Text style={text}>{formatChargingFleetAmount(period.publicCostExcludingVatMinor)} exkl. moms · {formatChargingFleetEnergy(period.publicEnergyWh)}</Text>
    </View>)} />;
}
