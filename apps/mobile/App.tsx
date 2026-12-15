import React, { useState } from 'react';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Linking, Pressable, ScrollView, StatusBar, Text, View } from 'react-native';
import { gridexBrand } from './brands/gridex.mjs';
import { EnergyAppShell } from './src/EnergyAppShell';
import { MarketPrices } from './src/MarketPrices';
import { ContractActions } from './src/ContractActions';
import { customerApi, customerWebOrigin } from './src/accountClient';
import { CustomerAccess } from './src/CustomerAccess';
import type { PriceArea } from './src/marketPriceData';
import { useMobileConfig } from './src/useMobileConfig';
import { chargingWebUrl, customerEndpoint } from './src/customerEndpoint';
import { MobileUpdateNotice } from './src/MobileUpdateNotice';
import { PushSettings } from './src/PushSettings';
import { pushConfigured, updateGridexPush, usePushInbox } from './src/gridexPush';
import { useCustomerAppLinks } from './src/useCustomerAppLinks';
import { useChargingLinkExpired } from './src/useChargingLinkExpired';
import { useGridexOta } from './src/useGridexOta';
import { chargingAppLinkOrigin, customerAppLinkOrigin, isChargingAppTarget } from '../../packages/mobile-foundation/src/customerAppLink';

const appLinkOrigin = customerAppLinkOrigin(process.env.EXPO_PUBLIC_APP_LINK_ORIGIN);
const chargingOrigin = chargingAppLinkOrigin(process.env.EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN, appLinkOrigin);

export default function App() {
  const [marketArea, setMarketArea] = useState<PriceArea>('SE3');
  const [linkError, setLinkError] = useState(false);
  const [dismissedUpdate, setDismissedUpdate] = useState('');
  const [fallbackErrorSequence, setFallbackErrorSequence] = useState<number | null>(null);
  const origin = customerApi ?? 'https://gridex.se';
  const webOrigin = customerWebOrigin ?? 'https://gridex.se';
  const { config, banner, unavailable, refresh, update, checking, verificationFailed } = useMobileConfig(origin);
  const appLinks = useCustomerAppLinks(appLinkOrigin, chargingOrigin);
  const pushInbox = usePushInbox();
  const ota = useGridexOta();
  const theme = gridexBrand.theme;
  const openNotice = async () => {
    setLinkError(false);
    try { await Linking.openURL(new URL(banner?.link === 'portal' ? '/mina-sidor' : '/kundservice', customerEndpoint(webOrigin, 'contracts')).href); }
    catch { setLinkError(true); }
  };
  const pendingLink = appLinks.pending;
  const chargingTarget = pendingLink && isChargingAppTarget(pendingLink.target) ? pendingLink.target : null;
  const chargingEnabled = config?.charging === 'available' && update?.status !== 'required';
  const fallbackLink = chargingTarget && !chargingEnabled ? pendingLink : null;
  const fallbackExpired = useChargingLinkExpired(fallbackLink?.expiresAt);
  const fallback = fallbackLink && chargingTarget ? <View style={{gap:6}}>
    {fallbackExpired && <Text accessibilityRole="alert" style={{color:theme.text}}>Länken har gått ut.</Text>}
    <Pressable accessibilityRole="link" style={{minHeight:48,justifyContent:'center'}} onPress={async () => {
      if (!appLinks.isCurrent(fallbackLink.sequence)) return;
      setFallbackErrorSequence(null);
      try {
        const target = fallbackLink.expiresAt > Date.now() ? chargingTarget : undefined;
        await Linking.openURL(chargingWebUrl(webOrigin, target));
        appLinks.resolve(fallbackLink.sequence);
      } catch {
        if (appLinks.isCurrent(fallbackLink.sequence)) setFallbackErrorSequence(fallbackLink.sequence);
      }
    }}><Text style={{color:theme.accent}}>Öppna Laddning på webben</Text></Pressable>
    {fallbackErrorSequence === fallbackLink.sequence && <Text accessibilityRole="alert" style={{color:theme.text}}>Mina sidor kunde inte öppnas.</Text>}
  </View> : null;
  if (update?.status === 'required') return <SafeAreaProvider>
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.canvas }}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={{ padding: 24 }}>
        <MobileUpdateNotice update={update} theme={theme} webOrigin={webOrigin} retry={refresh} checking={checking} verificationFailed={verificationFailed} />
        {fallback}
      </ScrollView>
    </SafeAreaView>
  </SafeAreaProvider>;
  const updateId = update ? `${update.target.version}/${update.target.build}` : '';
  const otaNotice = ota.status === 'idle' ? null : <View style={{ gap: 4 }}>
    {ota.status === 'downloading' && <Text accessibilityRole="alert" style={{ color: theme.text }}>Hämtar appuppdateringen…</Text>}
    {ota.status === 'ready' && <Text accessibilityRole="alert" style={{ color: theme.text }}>Appuppdateringen används nästa gång du öppnar appen från stängt läge.</Text>}
    {(ota.status === 'available' || ota.status === 'error') && <Pressable accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }}
      onPress={ota.status === 'available' ? () => void ota.prepare() : () => void ota.retry()}>
      <Text style={{ color: theme.accent }}>{ota.status === 'available' ? 'Hämta appuppdatering' : 'Uppdateringen kunde inte hämtas. Sök igen.'}</Text>
    </Pressable>}
  </View>;
  const notice = <>
    {fallback}
    {update && dismissedUpdate !== updateId && <MobileUpdateNotice update={update} theme={theme} webOrigin={webOrigin} retry={refresh}
      checking={checking} verificationFailed={verificationFailed} onDismiss={() => setDismissedUpdate(updateId)} />}
    {(banner || unavailable) && <View style={{ backgroundColor: theme.surface, padding: 14, gap: 8, borderRadius: 12 }}>
    {banner && <Text accessibilityRole="alert" style={{ color: theme.text }}>{banner.message}</Text>}
    {banner?.link && <Pressable accessibilityRole="link" onPress={() => void openNotice()} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ color: theme.accent }}>{banner.link === 'portal' ? 'Öppna Mina sidor' : 'Kontakta kundservice'}</Text>
    </Pressable>}
    {linkError && banner?.link && <Text accessibilityRole="alert" style={{ color: theme.text }}>Sidan kunde inte öppnas.</Text>}
    {unavailable && <Pressable accessibilityRole="button" onPress={refresh} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ color: theme.text }}>Appens driftstatus kunde inte hämtas. Försök igen.</Text>
    </Pressable>}
    </View>}
  </>;
  return <SafeAreaProvider><EnergyAppShell brand={gridexBrand} chargingEnabled={chargingEnabled} notice={notice}
    customerLinkSequence={chargingTarget && !chargingEnabled ? undefined : pendingLink?.sequence}
    customerLinkTab={chargingTarget ? 'Laddning' : 'Mer'}
    pricePanel={<MarketPrices origin={origin} theme={theme} initialArea={marketArea} onAreaChange={setMarketArea} />}
    contractPanel={<ContractActions origin={webOrigin} theme={theme} />}
    customerPanel={tab => <CustomerAccess brand={gridexBrand} consumption={tab === 'Förbrukning'} charging={tab === 'Laddning'} config={config} customerLinks={appLinks} signedOutNotice={otaNotice}
      push={pushConfigured ? { ...pushInbox, settings: (account, update) => <PushSettings key={account} account={account} update={update} theme={theme} />,
        revoke: (account, update) => updateGridexPush(account, update, false) } : undefined} />}
  /></SafeAreaProvider>;
}
