import React, { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import { customerApi } from './accountClient';
import { CustomerAccess } from './CustomerAccess';
import { CompanyHeading, KeyboardTools } from './EnergyAppShell';
import { useMobileConfig } from './useMobileConfig';

/** Only the authenticated service can grant access. A company config can narrow the account selection. */
export function ChargingOptimizerApp({ brand, company }: {
  brand: MobileBrand;
  company?: { accountId: string; webOrigin: string };
}) {
  const { config, update, checking, refresh, verificationFailed } = useMobileConfig(customerApi ?? '');
  const [failedUrl, setFailedUrl] = useState('');
  const theme = brand.theme;
  const required = update?.status === 'required';
  const enabled = !required && !verificationFailed && config?.charging === 'available' &&
    config.chargingModules?.planning === true;
  const open = async (url: string) => {
    setFailedUrl('');
    try { await Linking.openURL(url); }
    catch { setFailedUrl(url); }
  };
  const link = (label: string, url: string) =>
    <Pressable accessibilityRole="link" onPress={() => void open(url)} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ color: theme.accent, textDecorationLine: 'underline' }}>{label}</Text>
    </Pressable>;
  return <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, gap: 16 }}>
      <CompanyHeading brand={brand} />
      <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 32, fontWeight: '700' }}>Smartladdning</Text>
      <Text style={{ color: theme.muted }}>Planera efter pris, laddbehov och avresa. Du startar och stoppar laddningen själv.</Text>
      {!enabled && customerApi && <View>
        <Text accessibilityRole="alert" style={{ color: theme.text }}>{required ? 'Uppdatera appen för att använda laddplaneringen.'
          : checking ? 'Kontrollerar laddplaneringen…' : 'Laddplaneringen är inte tillgänglig just nu.'}</Text>
        {required && link('Hämta uppdateringen',update.storeUrl)}
        {!checking && <Pressable accessibilityRole="button" onPress={refresh} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: theme.accent }}>Kontrollera igen</Text>
        </Pressable>}
      </View>}
      <CustomerAccess key={JSON.stringify([brand.id, company?.accountId])} brand={brand} charging="optimizer"
        company={company} config={enabled ? config : null} />
      {link('Kundservice', brand.supportUrl)}
      {brand.privacyUrl && link('Integritetspolicy', brand.privacyUrl)}
      {!!failedUrl && <Text selectable accessibilityRole="alert" style={{ color: theme.text }}>Öppna i webbläsaren. {failedUrl}</Text>}
    </ScrollView>
    <KeyboardTools theme={theme} />
  </SafeAreaView></SafeAreaProvider>;
}
