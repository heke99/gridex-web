import { ChargingDetailPanel } from './ChargingDetailPanel';
import { FamilySharing, IndependentBatteryEditor } from './EnergyEditor';
import { ChargingPanel } from './ChargingPanel';
import { ConsumptionPanel } from './ConsumptionPanel';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import {CustomerList,ContractSummary} from './CustomerList';
import { customerRowStatus } from './listTools';
import { CustomerInvoiceList } from './CustomerInvoiceList';
import { CustomerMoveForm } from './CustomerMoveForm';
import { PhoneEditor } from './PhoneEditor';
import { CustomerExtraPanel } from './CustomerExtraPanel';
import { useCustomerAccount } from './useCustomerAccount';
import { useChargingLinkExpired } from './useChargingLinkExpired';
import { useAndroidBack } from './useAndroidBack';
import { customerWebOrigin } from './accountClient';
import { SupportComposer } from './SupportComposer';
import { InvoicePanel, SupportPanel } from './CustomerDetailPanels';
import { contractWebUrl, customerEndpoint, moveOutWebUrl } from './customerEndpoint';
import { customerBindingMessage, recoveryUrl, type Resource } from './customerData';
import { mobileFeatureForResource, type MobileConfig } from '../../../packages/mobile-foundation/src/mobileConfig';
import { customerAppTarget, customerAppTargetLabels, isChargingAppTarget, notificationAppTarget, type ChargingAppTarget, type CustomerAppLinkState } from '../../../packages/mobile-foundation/src/customerAppLink';
import type { PushRegistration } from '../../../packages/mobile-foundation/src/customerPush';

type UpdatePush = (account: string, registration: PushRegistration) => Promise<boolean>;
export type CustomerPushControls = {
  settings: (account: string, update: UpdatePush) => React.ReactNode;
  revoke: (account: string, update: UpdatePush) => Promise<unknown>;
  pending: string | null;
  boundAccount: string | null;
  expiresAt: number | null;
  bind: (reference: string, account: string) => void;
  consume: (reference: string) => void;
};

const labels: Record<Resource, string> = { contracts: 'Avtal', sites: 'Anläggningar', invoices: 'Fakturor', support: 'Support', profile:'Profil', notifications:'Meddelanden', documents:'Dokument', powers:'Fullmakter', archive:'Fullmaktsarkiv', acceptances:'Godkännanden' };
export function CustomerAccess({ brand, consumption = false, charging = false, company, config, customerLinks, push, signedOutNotice }: {
  brand: MobileBrand; consumption?: boolean; charging?: boolean | 'optimizer'; config?: MobileConfig | null;
  company?: {accountId: string; webOrigin: string};
  customerLinks?: CustomerAppLinkState; push?: CustomerPushControls; signedOutNotice?: React.ReactNode;
}) {
  const a = useCustomerAccount(brand.id, consumption || !!charging, charging ? undefined : customerLinks);
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [linkError, setLinkError] = useState('');
  const [invoiceQuestion, setInvoiceQuestion] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [pushUnavailable, setPushUnavailable] = useState(false);
  const pendingPush = push?.pending;
  const consumePush = push?.consume;
  const bindPush = push?.bind;
  const boundPushAccount = push?.boundAccount;
  const pushExpiresAt = push?.expiresAt;
  const openCustomerLink = customerLinks?.open;
  const resolvePushTarget = a.resolvePushTarget;
  const pendingLink = customerLinks?.pending;
  const chargingTarget = charging && pendingLink && isChargingAppTarget(pendingLink.target) ? pendingLink.target : null;
  const chargingLinkExpired = useChargingLinkExpired(chargingTarget ? pendingLink?.expiresAt : undefined);
  const bindLink = customerLinks?.bind;
  const chargingLinkSequence = chargingTarget ? pendingLink?.sequence : undefined;
  const chargingLinkAccount = chargingTarget ? pendingLink?.account : null;
  useEffect(() => {
    if (chargingLinkSequence !== undefined && !chargingLinkAccount && a.account && a.active && pendingLink && pendingLink.expiresAt > Date.now()) {
      bindLink?.(chargingLinkSequence, a.account);
    }
  }, [a.account, a.active, bindLink, chargingLinkAccount, chargingLinkSequence, pendingLink]);
  const openChargingTarget = (section: ChargingAppTarget['section'], reference: string) => {
    const target = customerAppTarget(section, reference);
    if (target && a.account) customerLinks?.open(target, a.account);
  };
  const dismissChargingTarget = () => {
    if (chargingLinkSequence !== undefined) customerLinks?.resolve(chargingLinkSequence);
  };
  const detailList = consumption || charging ? null : a.resource === 'invoiceDetail' ? 'invoices' : a.resource === 'supportDetail' ? 'support' : null;
  useAndroidBack(!a.active || !a.authenticated ? null : chargingTarget ? dismissChargingTarget
    : detailList ? () => { if (!a.navigationBlocked) void a.switchView(detailList); } : null);
  useEffect(() => {
    if (!pendingPush || !a.account || !a.active || a.busy || !openCustomerLink || !consumePush || !bindPush) return;
    const account = a.account;
    const controller = new AbortController();
    if (!boundPushAccount) { bindPush(pendingPush, account); return; }
    const available = boundPushAccount === account && (!pushExpiresAt || pushExpiresAt > Date.now());
    void (available ? resolvePushTarget(account, pendingPush, controller.signal) : Promise.resolve(null)).then(target => {
      if (target === undefined || controller.signal.aborted) return;
      openCustomerLink(target ?? { section: 'inkorg' }, account);
      setPushUnavailable(target === null);
      consumePush(pendingPush);
    });
    return () => controller.abort();
  }, [a.account, a.active, a.busy, bindPush, boundPushAccount, consumePush, openCustomerLink, pendingPush, pushExpiresAt, resolvePushTarget]);
  const openSupportWeb = async () => {
    try {
      const url = new URL(contractWebUrl(customerWebOrigin!, 'support'));
      if (a.support) url.searchParams.set('case', a.support.reference);
      await Linking.openURL(url.href);
    }
    catch { setLinkError('Kunde inte öppna Mina sidor på webben.'); }
  };
  const openMoveOutWeb = async (facilityReference: string) => {
    setLinkError('');
    try { await Linking.openURL(moveOutWebUrl(customerWebOrigin, facilityReference)); }
    catch { setLinkError('Flyttanmälan kunde inte öppnas på webben.'); }
  };
  const openContractWeb = async (action: 'support' | 'documents' | 'termination', reference: string) => {
    setLinkError('');
    try { await Linking.openURL(contractWebUrl(customerWebOrigin!, action, reference)); }
    catch { setLinkError('Avtalssidan kunde inte öppnas på webben.'); }
  };
  const openBindingWeb = async (path: '/aktivera-kundkonto' | '/kundservice') => {
    setLinkError('');
    try { await Linking.openURL(new URL(path, customerEndpoint(customerWebOrigin, 'contracts')).href); }
    catch { setLinkError('Sidan kunde inte öppnas på webben.'); }
  };
  const canLogin = !a.busy && !a.logoutFailed && Boolean(email.trim() && password);
  const submitLogin = () => {
    if (!canLogin) return;
    setPassword('');
    setLinkError('');
    void a.login(email, password);
  };
  const t = brand.theme;
  const optimizerOnly = charging === 'optimizer';
  const modules = config?.chargingModules;
  const planningEnabled = config?.charging === 'available' && modules?.planning === true;
  const listResource = a.resource === 'invoiceDetail' ? 'invoices' : a.resource === 'supportDetail' ? 'support' : a.resource;
  const visibleRows = a.resource === 'notifications' && unread ? a.rows?.filter(row => row.status === 'unread' && !row.readAt) : a.rows;
  const feature = charging ? undefined : mobileFeatureForResource(consumption ? 'consumption' : a.resource);
  const paused = Boolean(feature && config && config.features[feature] !== 'available');
  const button = { minHeight: 48, padding: 14, borderRadius: 12, backgroundColor: t.accent };
  const input = { color: t.text, padding: 14, borderWidth: 1, borderColor: t.muted, borderRadius: 12 };
  if (!a.configured) return <Text style={{ color: t.muted }}>Kundanslutningen är inte konfigurerad i detta testbygge.</Text>;
  if (!a.active) return <Text style={{ color: t.muted }}>Kunduppgifterna är dolda när appen är inaktiv.</Text>;
  const openRecovery = async () => {
    setPassword(''); setLinkError('');
    try {
      const url = company ? new URL('/auth/recovery', customerEndpoint(company.webOrigin, 'contracts')).href
        : recoveryUrl(customerWebOrigin!);
      await Linking.openURL(url);
    }
    catch { setLinkError('Kunde inte öppna lösenordsåterställningen. Försök igen.'); }
  };
  return <View testID={`customer-${consumption ? 'consumption' : a.resource}-${a.busy ? 'loading' : 'idle'}`} style={{ gap: 14, backgroundColor: t.surface, padding: 20, borderRadius: 20 }}>
    {a.restore === 'checking' ? <Text style={{ color: t.muted }}>Kontrollerar din inloggning…</Text> : a.restore === 'failed' ? <>
      <Text accessibilityRole="header" style={{ color: t.text, fontSize: 20 }}>Ingen anslutning just nu</Text>
      <Text accessibilityRole="alert" style={{ color: t.text }}>Vi kan inte hämta dina uppgifter. Kontrollera nätet och försök igen. Din inloggning finns kvar.</Text>
      <Pressable testID="customer-restore-retry" accessibilityRole="button" disabled={a.busy} onPress={() => void a.retry()} style={button}>
        <Text style={{ color: t.accentText, textAlign: 'center' }}>Försök igen</Text>
      </Pressable>
    </> : !a.authenticated ? <>
      <Text accessibilityRole="header" style={{ color: t.text, fontSize: 20 }}>{company ? 'Logga in på laddkontot' : 'Logga in på Mina sidor'}</Text>
      <Text style={{ color: t.muted }}>{company ? 'Använd kontot som är kopplat till företaget.' : 'Använd samma konto som på hemsidan.'}</Text>
      {a.signedOut && !a.busy && !password && !customerLinks?.pending && !pendingPush && signedOutNotice}
      {customerLinks?.pending && <Text style={{ color: t.muted }}>Logga in för att öppna länken.</Text>}
      <TextInput inputAccessoryViewID="gridex-keyboard-tools" accessibilityLabel="E-post" placeholder="E-post" placeholderTextColor={t.muted} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="username" value={email} onChangeText={setEmail} editable={!a.busy} style={input} />
      <TextInput testID="customer-login-password" inputAccessoryViewID="gridex-keyboard-tools" accessibilityLabel="Lösenord" placeholder="Lösenord" placeholderTextColor={t.muted} secureTextEntry autoComplete="current-password" returnKeyType="go" onSubmitEditing={submitLogin} textContentType="password" value={password} onChangeText={setPassword} editable={!a.busy} style={input} />
      <Pressable testID="customer-login-submit" accessibilityRole="button" disabled={!canLogin} onPress={submitLogin} style={[button, { opacity: canLogin ? 1 : 0.5 }]}>
        <Text style={{ color: t.accentText, textAlign: 'center', fontWeight: '700' }}>Logga in</Text>
      </Pressable>
      <Pressable accessibilityRole="link" disabled={a.busy} onPress={() => void openRecovery()} style={{ minHeight: 48, justifyContent: 'center' }}><Text style={{ color: t.accent }}>Glömt lösenord? Återställ på hemsidan</Text></Pressable>
    </> : <>
      <Text accessibilityRole="header" style={{ color: t.text, fontSize: 20 }}>{company ? 'Mitt laddkonto' : 'Mina sidor'}</Text>
      {!charging && a.bindingProblem && <View style={{ gap: 8 }}>
        <Text accessibilityRole="alert" style={{ color: t.text }}>{customerBindingMessage(a.bindingProblem)}</Text>
        {customerWebOrigin && a.bindingProblem === 'customer_binding_required' && <Pressable accessibilityRole="link" style={button} onPress={() => void openBindingWeb('/aktivera-kundkonto')}>
          <Text style={{ color: t.accentText }}>Koppla kundkontot på webben</Text>
        </Pressable>}
        {customerWebOrigin && a.bindingProblem === 'customer_binding_out_of_sync' && <Pressable accessibilityRole="link" style={button} onPress={() => void openBindingWeb('/kundservice')}>
          <Text style={{ color: t.accentText }}>Kontakta kundservice</Text>
        </Pressable>}
      </View>}
      {pushUnavailable && a.resource === 'notifications' && <Text accessibilityRole="alert" style={{ color: t.text }}>Aviseringens meddelande kunde inte öppnas. Inkorgen visas.</Text>}
      {!charging && a.linkNotice && <Text accessibilityRole="alert" style={{ color: t.text }}>{a.linkNotice}</Text>}
      {paused && <Text accessibilityRole="alert" style={{ color: t.text }}>Funktionen är tillfälligt otillgänglig i appen.</Text>}
      {consumption && !paused && <ConsumptionPanel theme={t} read={a.readConsumption} initialPreference={a.consumptionPreference} onPreferenceChange={a.setConsumptionPreference} />}
      {charging && !optimizerOnly && a.account && !chargingTarget && (modules?.family ?? (process.env.EXPO_PUBLIC_GRIDEX_FAMILY_DEPARTURES==='true')) &&
        <FamilySharing key={'family-'+a.account} call={a.planEnergy} theme={t}/>}
      {charging && !optimizerOnly && a.account && !chargingTarget && (modules?.independent ?? (process.env.EXPO_PUBLIC_GRIDEX_INDEPENDENT_BATTERY==='true')) &&
        <IndependentBatteryEditor key={'battery-sites-'+a.account} call={a.planEnergy} theme={t}/>}
      {charging && a.account && (!optimizerOnly || planningEnabled) && (chargingTarget && pendingLink ? (
        chargingLinkExpired || (chargingLinkAccount && chargingLinkAccount !== a.account)
          ? <View><Text accessibilityRole="alert" style={{color:t.text}}>Länken kunde inte öppnas för det aktuella kundkontot.</Text>
            <Pressable accessibilityRole="button" style={button} onPress={dismissChargingTarget}><Text style={{color:t.accentText}}>Tillbaka till Laddning</Text></Pressable></View>
          : chargingLinkAccount === a.account
            ? <ChargingDetailPanel key={`${a.account}:${chargingLinkSequence}`} target={chargingTarget} theme={t} read={a.readChargingDetail} back={dismissChargingTarget} />
            : <ActivityIndicator accessibilityLabel="Verifierar kundkontot" color={t.accent} />
      ) : <ChargingPanel optimizerOnly={optimizerOnly} modules={modules} planEnergy={a.planEnergy} key={a.account} theme={t} read={a.readCharging} readOrders={a.readChargingOrders}
        fixedAccount={optimizerOnly ? company?.accountId : undefined} webOrigin={company?.webOrigin}
        readVehicles={a.readChargingVehicles} readFleetCosts={a.readChargingFleetCosts} readFleetVehicleCosts={a.readChargingFleetVehicleCosts}
        readFleetUnassignedCosts={a.readChargingFleetUnassignedCosts}
        readHomeSettlements={a.readChargingHomeSettlements}
        openSession={customerLinks ? reference => openChargingTarget('laddsession', reference) : undefined}
        openOrder={customerLinks ? reference => openChargingTarget('laddorder', reference) : undefined} />)}
      {!consumption && !charging && <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(Object.keys(labels) as Resource[]).filter(key => key !== 'archive' || brand.id === 'gridex').map(resource => <Pressable key={resource} accessibilityRole="button" accessibilityState={{ selected: listResource === resource, disabled: a.navigationBlocked }} disabled={a.navigationBlocked} onPress={() => void a.switchView(resource)} style={{ minHeight: 48, padding: 10, borderWidth: 1, borderColor: listResource === resource ? t.accent : t.muted, borderRadius: 10 }}><Text style={{ color: t.text }}>{labels[resource]}</Text></Pressable>)}
      </View>
      {!paused && <>
      {a.resource === 'contracts' && a.account && a.rows && !a.bindingProblem &&
        <CustomerMoveForm key={a.account} theme={t} busy={a.busy} submit={a.submitMove} />}
      {a.resource === 'notifications' && a.rows && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: !unread }} onPress={() => setUnread(false)} style={button}><Text style={{ color: t.accentText }}>Alla</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: unread }} onPress={() => setUnread(true)} style={button}><Text style={{ color: t.accentText }}>Olästa</Text></Pressable>
      </View>}
      {a.resource === 'invoices' && a.account && <CustomerInvoiceList key={a.account}
        electricityIssuer={brand.id === 'gridex' ? 'Gridex El AB' : null}
        electricity={visibleRows ?? null} electricityHasMore={Boolean(a.nextCursor)} busy={a.busy} theme={t}
        read={config?.charging === 'available' ? a.readChargingInvoices : undefined} webOrigin={customerWebOrigin}
        loadMore={() => void a.loadMore()} reloadElectricity={() => void a.retry()}
        openElectricity={reference => void a.select('invoiceDetail',reference)} />}
      {a.resource !== 'invoices' && visibleRows && <CustomerList key={a.resource} resource={listResource} rows={visibleRows} partial={Boolean(a.nextCursor || a.error)} theme={t}>{row => {
        const target = a.resource === 'notifications' && customerLinks ? notificationAppTarget(row.entityType, row.entityId) : null;
        return <View key={row.reference} style={{ gap: 6, paddingVertical: 10 }}>
        <Text style={{ color: t.text, fontWeight: '600' }}>{a.resource === 'archive' ? 'Fullmakt' : String(row.name ?? row.address ?? row.number ?? row.title ?? row.reference)}</Text>
        {a.resource === 'profile' && <PhoneEditor key={row.reference} value={typeof row.phone==='string'?row.phone:null} theme={t} busy={a.busy} submit={a.updatePhone}/>}
        {a.resource === 'notifications' && row.status!=='read' && !row.readAt && <Pressable accessibilityRole="button" disabled={a.busy} onPress={()=>void a.markNotificationRead(row.reference)} style={button}><Text style={{color:t.accentText}}>Markera som läst</Text></Pressable>}
        {target && <Pressable accessibilityRole="button" disabled={a.busy} onPress={() => a.openNotificationTarget(row)} style={button}>
          <Text style={{ color: t.accentText }}>{customerAppTargetLabels[target.section]}</Text>
        </Pressable>}
        {a.resource === 'support' && <>
          <Pressable accessibilityRole="button" disabled={a.busy} onPress={() => void a.select('supportDetail', row.reference)} style={button}><Text style={{ color: t.accentText }}>Öppna ärende och meddelanden</Text></Pressable>
        </>}
        {a.resource === 'contracts' && <>
          <ContractSummary row={row} theme={t}/>
          {customerWebOrigin && <>
            <Pressable accessibilityRole="link" disabled={a.busy} onPress={() => void openContractWeb('support', row.reference)} style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text style={{ color: t.accent }}>Få hjälp att byta avtalet</Text>
            </Pressable>
            {row.lifecycle !== 'ended' && Boolean(row.facilityReference) && <Pressable accessibilityRole="link" disabled={a.busy}
              onPress={() => void openContractWeb('termination', row.reference)} style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text style={{ color: t.accent }}>Begär uppsägning på webben</Text>
            </Pressable>}
            <Pressable accessibilityRole="link" disabled={a.busy} onPress={() => void openContractWeb('documents', row.reference)} style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text style={{ color: t.accent }}>Visa avtalsdokument på webben</Text>
            </Pressable>
          </>}
        </>}
        {a.resource === 'sites' && <>
          <Text style={{ color: t.muted }}>{[row.postalCode, row.city].filter(Boolean).join(' ')}</Text>
          <Text style={{ color: t.muted }}>Anläggning: {row.facilityId ?? 'Uppgift saknas'}</Text>
          <Text style={{ color: t.muted }}>Elområde: {row.priceArea ?? 'Uppgift saknas'}</Text>
          {a.account && !a.bindingProblem && <CustomerMoveForm key={a.account + row.reference} theme={t} busy={a.busy} submit={a.submitMove} facility={row.reference} />}
          <Pressable accessibilityRole="link" disabled={a.busy} onPress={() => void openMoveOutWeb(row.reference)} style={{ minHeight: 48, justifyContent: 'center' }}>
            <Text style={{ color: t.accent }}>Flyttanmälan och kvitton på webben</Text>
          </Pressable>
        </>}
        {['profile','notifications','documents','powers','archive','acceptances'].includes(a.resource) ? <CustomerExtraPanel resource={a.resource as Resource} row={row} theme={t} busy={a.busy} open={()=>a.resource === 'archive' ? void a.openArchive(row) : void a.openDocument(null,row.reference,url=>Linking.openURL(url),typeof row.version === 'string' ? row.version : undefined)} /> : <Text style={{ color: t.muted }}>Status: {customerRowStatus(a.resource as Resource, row)}</Text>}
        </View>;
      }}</CustomerList>}
      {!a.bindingProblem && a.resource === 'support' && <SupportComposer theme={t} busy={a.busy} draft={a.supportDrafts.new}
        changeDraft={draft => a.saveSupportDraft('new', draft)} submit={(title, message, category) => a.submitSupport(title, message, undefined, category)} />}
      {a.support && a.support.status !== 'closed' && a.support.status !== 'resolved' && <SupportComposer key={a.support.reference} theme={t} busy={a.busy} reply
        draft={a.supportDrafts[`case:${a.support.reference}`]} changeDraft={draft => a.saveSupportDraft(`case:${a.support!.reference}`, draft)}
        submit={(title, message) => a.submitSupport(title, message, a.support!.reference)} />}
      {a.resource === 'support' && a.nextCursor && <Pressable accessibilityRole="button" disabled={a.busy} onPress={() => void a.loadMore()} style={button}><Text style={{ color: t.accentText }}>Visa fler ärenden</Text></Pressable>}
      {['sites', 'documents', 'notifications', 'contracts', 'powers', 'archive', 'acceptances'].includes(a.resource) && a.nextCursor && <Pressable accessibilityRole="button" disabled={a.busy} onPress={() => void a.loadMore()} style={button}><Text style={{ color: t.accentText }}>Visa fler</Text></Pressable>}
      {a.invoice && <InvoicePanel invoice={a.invoice} theme={t} busy={a.busy} back={() => void a.select('invoices')} openDocument={reference => void a.openDocument(a.invoice!.reference, reference, url => Linking.openURL(url))} />}
      {a.invoice && (!config || config.features.support === 'available') && <>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: invoiceQuestion === a.invoice.reference }} disabled={a.busy}
          onPress={() => setInvoiceQuestion(invoiceQuestion === a.invoice!.reference ? null : a.invoice!.reference)} style={button}>
          <Text style={{ color: t.accentText }}>Fråga om fakturan</Text>
        </Pressable>
        {invoiceQuestion === a.invoice.reference && <SupportComposer key={a.invoice.reference} theme={t} busy={a.busy} invoice
          draft={a.supportDrafts[`invoice:${a.invoice.reference}`]} changeDraft={draft => a.saveSupportDraft(`invoice:${a.invoice!.reference}`, draft)}
          submit={(title, message) => a.submitSupport(title, message, undefined, 'invoice', a.invoice!.reference)} />}
      </>}
      {a.support && <SupportPanel detail={a.support} theme={t} busy={a.busy} back={() => void a.select('support')} openWeb={() => void openSupportWeb()} />}
      {a.support && a.nextCursor && <Pressable accessibilityRole="button" disabled={a.busy} onPress={() => void a.loadMore()} style={button}><Text style={{ color: t.accentText }}>Visa fler meddelanden</Text></Pressable>}
      {a.resource !== 'invoices' && <Pressable accessibilityRole="button" disabled={a.busy} onPress={() => void a.retry()} style={button}><Text style={{ color: t.accentText, textAlign: 'center' }}>Hämta igen</Text></Pressable>}
      </>}
      </>}
    </>}
    {a.busy && <ActivityIndicator accessibilityLabel="Hämtar kunduppgifter" color={t.accent} />}
    {!a.restore && (a.error || linkError) !== '' && <Text accessibilityRole="alert" style={{ color: t.text }}>{a.error || linkError}</Text>}
    {a.active && a.account && !consumption && !charging && push?.settings(a.account, a.updatePush)}
    {(a.busy || a.authenticated || a.logoutFailed || a.restore === 'failed') && <Pressable accessibilityRole="button" disabled={leaving || (a.busy && a.logoutFailed)} onPress={() => {
      setEmail(''); setPassword(''); setLinkError(''); setInvoiceQuestion(null); setPushUnavailable(false);
      if (customerLinks?.pending) customerLinks.resolve(customerLinks.pending.sequence);
      if (push?.pending) push.consume(push.pending);
      if (!a.account || !push) { a.logout(); return; }
      setLeaving(true);
      const { account, updatePush } = a;
      let cancelTimeout = () => {};
      const deadline = new Promise(resolve => {
        const timeout = setTimeout(resolve, 3_000);
        cancelTimeout = () => clearTimeout(timeout);
      });
      void Promise.race([push.revoke(account, updatePush), deadline])
        .catch(() => undefined).finally(() => { cancelTimeout(); setLeaving(false); a.logout(); });
    }} style={button}><Text style={{ color: t.accentText, textAlign: 'center' }}>{a.logoutFailed ? 'Försök logga ut igen' : a.busy ? 'Avbryt och logga ut' : 'Logga ut'}</Text></Pressable>}
  </View>;
}
