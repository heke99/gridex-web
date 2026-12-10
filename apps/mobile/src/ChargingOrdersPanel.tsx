import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import { chargingOrderLabel, type ChargingOrders } from '../../../packages/mobile-foundation/src/chargingOverview';
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';
import type { ChargingReadError } from './ChargingPanel';

type OrdersQuery = { account: string; cursor?: string };
type OrdersResult = { data: ChargingOrders } | { error: ChargingReadError };
export type ChargingOrdersRead = (query: OrdersQuery, signal: AbortSignal) => Promise<OrdersResult>;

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
  const [query, setQuery] = useState<OrdersQuery | null>(null);
  const [result, setResult] = useState<{ query: OrdersQuery; value: OrdersResult } | null>(null);
  const currentQuery = query?.account === account ? query : null;

  useEffect(() => {
    if (!currentQuery) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult({ query: currentQuery, value: { error: 'unavailable' } });
    }, 15000);
    void read(currentQuery, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ query: currentQuery, value });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ query: currentQuery, value: { error: 'unavailable' } });
    }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [currentQuery, read]);

  const action = { minHeight: 48, justifyContent: 'center' as const };
  const text = { color: theme.text };
  const accent = { color: theme.accent };
  const loadPage = (cursor?: string) => {
    setResult(null);
    setQuery(cursor ? { account, cursor } : { account });
  };
  const showLatest = () => loadPage();

  if (!currentQuery) return <Pressable accessibilityRole="button" style={action} onPress={showLatest}>
    <Text style={accent}>Visa beställningar</Text>
  </Pressable>;

  const value = result?.query === currentQuery ? result.value : null;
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
      const label = [formatCustomerDate(order.createdAt), order.plate, chargingOrderLabel(order.status)].filter(Boolean).join(' · ');
      return openOrder ? <Pressable key={order.id} accessibilityRole="button" style={action} onPress={() => openOrder(order.id)}>
        <Text style={accent}>{label}</Text>
      </Pressable> : <Text key={order.id} style={text}>{label}</Text>;
    }) : <Text style={text}>{currentQuery.cursor ? 'Inga äldre beställningar.' : 'Inga beställningar på kontot.'}</Text>}
    {nextCursor && <Pressable accessibilityRole="button" style={action} onPress={() => loadPage(nextCursor)}>
      <Text style={accent}>Visa äldre beställningar</Text>
    </Pressable>}
    {currentQuery.cursor && <Pressable accessibilityRole="button" style={action} onPress={showLatest}>
      <Text style={accent}>Visa nyaste beställningar</Text>
    </Pressable>}
  </View>;
}
