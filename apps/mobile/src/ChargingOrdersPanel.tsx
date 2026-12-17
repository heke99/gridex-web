import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import { chargingOrderLabel, type ChargingOrders } from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDateTime } from '../../../packages/mobile-foundation/src/customerDate';
import type { ChargingReadError } from './ChargingPanel';
import { useChargingPage, type ChargingPageRead } from './useChargingPage';

export type ChargingOrdersRead = ChargingPageRead<ChargingOrders>;

const messages: Record<ChargingReadError, string> = {
  link: 'Koppla ditt laddkonto för att se beställningarna.',
  denied: 'Du har inte åtkomst till beställningarna för det här laddkontot.',
  unavailable: 'Beställningarna kan inte hämtas just nu.',
};

export function ChargingOrdersPanel({ account, theme, read, openOrder }: {
  account: string;
  theme: MobileBrand['theme'];
  read: ChargingOrdersRead;
  openOrder?: (reference: string) => void;
}) {
  const { query, value, loadPage } = useChargingPage(account, read);

  const action = { minHeight: 48, justifyContent: 'center' as const };
  const text = { color: theme.text };
  const accent = { color: theme.accent };
  const showLatest = () => loadPage();

  if (!query) return <Pressable accessibilityRole="button" style={action} onPress={showLatest}>
    <Text style={accent}>Visa beställningar</Text>
  </Pressable>;

  if (!value) return <ActivityIndicator accessibilityLabel="Hämtar beställningarna" color={theme.accent} />;
  if ('error' in value) return <View style={{ gap: 8 }}>
    <Text accessibilityRole="alert" style={text}>{messages[value.error]}</Text>
    {value.error === 'unavailable' && <Pressable accessibilityRole="button" style={action} onPress={showLatest}>
      <Text style={accent}>Försök hämta beställningarna igen</Text>
    </Pressable>}
  </View>;

  const { orders, page } = value.data;
  const nextCursor = page.nextCursor;
  return <View style={{ gap: 8 }}>
    <Text accessibilityRole="header" style={[text, { fontWeight: '700' }]}>Beställningar</Text>
    {orders.length ? orders.map(order => {
      const label = [formatCustomerDateTime(order.createdAt), order.id.slice(0,8), order.plate, chargingOrderLabel(order.status, order.checkoutFailure,order.paymentHeldForElectricity,order.refundStatus)].filter(Boolean).join(' · ');
      return openOrder ? <Pressable key={order.id} accessibilityRole="button" style={action} onPress={() => openOrder(order.id)}>
        <Text style={accent}>{label}</Text>
      </Pressable> : <Text key={order.id} style={text}>{label}</Text>;
    }) : <Text style={text}>{query.cursor ? 'Inga äldre beställningar.' : 'Inga beställningar på kontot.'}</Text>}
    {nextCursor && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage(nextCursor)}>
      <Text style={accent}>Visa äldre beställningar</Text>
    </Pressable>}
    {query.cursor && <Pressable accessibilityRole="button" style={action} onPress={showLatest}>
      <Text style={accent}>Visa nyaste beställningar</Text>
    </Pressable>}
  </View>;
}
