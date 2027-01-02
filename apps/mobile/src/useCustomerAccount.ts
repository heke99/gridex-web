import {
  chargingDetailResource, isChargingCursor, isChargingFleetMonth, isChargingMonth, isChargingOverviewId, parseChargingDetail, parseChargingFleetCosts,
  parseChargingFleetUnassignedCosts,
  parseChargingFleetVehicleCosts, parseChargingHomeSettlements, parseChargingOrders, parseChargingOverview, parseChargingVehicles,
} from '../../../packages/mobile-foundation/src/chargingOverview';
import { isChargingInvoiceCursor, parseChargingInvoices } from '../../../packages/mobile-foundation/src/chargingInvoices';
import type { ChargingHomeSettlementsRead, ChargingRead, ChargingReadError } from './ChargingPanel';
import type { ChargingDetailRead } from './ChargingDetailPanel';
import type { ChargingOrdersRead } from './ChargingOrdersPanel';
import type { ChargingInvoicesRead } from './CustomerInvoiceList';
import type { ChargingFleetCostsRead, ChargingFleetUnassignedCostsRead, ChargingFleetVehicleCostsRead, ChargingVehiclesRead } from './ChargingFleetPanels';
import { DAILY_CONSUMPTION_MEDIA_TYPE } from '../../../packages/customer-backend/consumption.mjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { archivePdfPath, shareArchivePdf, verifiedArchiveBytes } from './archivePdf';
import { customerEndpoint } from './customerEndpoint';
import { createAccountClient, customerApi, cancelAccountAuth, savedLogout } from './accountClient';
import { isAuthApiError, isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import { abortable } from './abortable';
import { ConsumptionReadError, consumptionReadError, customerBindingProblem, parseCustomerRows, type CustomerBindingProblem, type CustomerRow } from './customerData';
import { customerViewPath, invoiceDetailListRow, parseInvoiceDetail, parseSupportDetail, parseSupportContinuation, parseSupportMessage, parseDocumentLink, type CustomerView } from './detailData';
import type { InvoiceDetail, SupportDetail } from '../../../packages/mobile-foundation/src/customerDetails';
import type { SupportCategory } from '../../../packages/mobile-foundation/src/supportCategories';
import { beginMobileWriteAttempt } from './mobileWriteAttempt';
import { flushSupportDrafts, loadSupportDraft, queueSupportDraft, removeSupportDraft, type SupportDraft } from './supportDraftStorage';
import { fetchMobileCustomer } from './mobileInstallation';
import { customerAppTarget, isChargingAppTarget, notificationAppTarget, type ElectricityAppTarget, type CustomerAppLinkState, type CustomerAppTarget, type PendingCustomerAppLink } from '../../../packages/mobile-foundation/src/customerAppLink';
import { isPushMessageReference, type PushRegistration } from '../../../packages/mobile-foundation/src/customerPush';

export type ConsumptionPreference = { facility: string; days: number };
export type { SupportDraft } from './supportDraftStorage';
const defaultConsumptionPreference = { facility: '', days: 7 };
const paginatedViews = new Set<CustomerView>(['sites', 'documents', 'notifications', 'invoices', 'support', 'contracts', 'powers', 'archive', 'acceptances']);
const linkedViews: Record<ElectricityAppTarget['section'], CustomerView> = { faktura: 'invoiceDetail', avtal: 'contracts', support: 'supportDetail', inkorg: 'notifications' };
type InvoiceList = { account: string; rows: CustomerRow[]; nextCursor: string | null; cursors: Set<string>; notice: string };
type NotificationList = { account: string; rows: CustomerRow[]; nextCursor: string | null };

function notificationRows(rows: CustomerRow[], verifiedReads: Map<string, string | null>) {
  return rows.map(row => {
    const readAt = typeof row.readAt === 'string' && Number.isFinite(Date.parse(row.readAt)) ? row.readAt : null;
    const seen = verifiedReads.get(row.reference);
    if (row.status === 'read' || readAt) {
      const recent = readAt && (!seen || Date.parse(readAt) > Date.parse(seen)) ? readAt : seen ?? null;
      verifiedReads.set(row.reference, recent);
    }
    return verifiedReads.has(row.reference) ? { ...row, status: 'read', readAt: verifiedReads.get(row.reference) ?? null } : row;
  });
}

async function verifyInvoiceOverlap(rows: Map<string, CustomerRow>, references: string[], token: string, signal: AbortSignal) {
  const queue = references.values();
  let unverified = false;
  let expired = false;
  await Promise.all(Array.from({ length: Math.min(4, references.length) }, async () => {
    for (const reference of queue) {
      if (expired || signal.aborted) return;
      try {
        const path = customerViewPath('invoiceDetail', reference);
        const response = await abortable(fetchMobileCustomer(customerEndpoint(customerApi, path, undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH), {
          headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store',
        }), signal);
        if (response.status === 401) { expired = true; return; }
        if (response.status === 404) {
          const failure = await abortable(response.json(), signal);
          if (failure?.code === 'invoice_not_found') { rows.delete(reference); continue; }
        }
        if (!response.ok) throw new Error('Invoice verification unavailable');
        const invoice = parseInvoiceDetail(await abortable(response.json(), signal), reference);
        const previous = rows.get(reference);
        if (previous) rows.set(reference, invoiceDetailListRow(invoice, previous));
      } catch {
        unverified = true;
      }
    }
  }));
  return { unverified, expired };
}

class LoginError extends Error {}
/** The same answer for every refused login, so it never reveals whether an account exists. */
function loginError(error: unknown) {
  if (!isAuthApiError(error)) return new Error('login');
  return new LoginError(error.status === 429 || error.status >= 500
    ? 'Inloggningen är tillfälligt otillgänglig. Försök igen om en stund.' : 'Fel e-post eller lösenord. Försök igen.');
}

export function useCustomerAccount(brand: string, consumption = false, customerLinks?: CustomerAppLinkState) {
  const [client] = useState(() => createAccountClient(brand));
  const [authenticated, setAuthenticated] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [restore, setRestore] = useState<'checking' | 'failed' | null>(null);
  const verifiedAccount = useRef<string | null>(null);
  const [consumptionPreference, setConsumptionPreference] = useState<ConsumptionPreference>(defaultConsumptionPreference);
  const [busy, setBusy] = useState(false);
  const [readingList, setReadingList] = useState(false);
  const [rows, setRows] = useState<CustomerRow[] | null>(null);
  const [resource, setResource] = useState<CustomerView>('contracts');
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [support, setSupport] = useState<SupportDetail | null>(null);
  const [supportDrafts, setSupportDrafts] = useState<Record<string, SupportDraft>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [bindingProblem, setBindingProblem] = useState<CustomerBindingProblem | null>(null);
  const [linkNotice, setLinkNotice] = useState('');
  const [linkRetry, setLinkRetry] = useState(0);
  const currentMode = useRef(consumption);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [restoreTick, setRestoreTick] = useState(0);
  const generation = useRef(0); const inFlight = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const replaceableRead = useRef<AbortController | null>(null);
  const failedCursor = useRef<string | undefined>(undefined);
  const supportList = useRef<{ account: string; rows: CustomerRow[]; nextCursor: string | null } | null>(null);
  const invoiceList = useRef<InvoiceList | null>(null);
  const notificationList = useRef<NotificationList | null>(null);
  const notificationReads = useRef(new Map<string, string | null>());
  const listCursors = useRef(new Set<string>());
  const notificationCursors = useRef(new Set<string>());
  const supportMessageCursors = useRef(new Set<string>());
  const selected = useRef<{ view: CustomerView; reference?: string }>({ view: 'contracts' });
  const firstContractPage = useRef<{ account: string; rows: CustomerRow[]; nextCursor: string | null; until: number } | null>(null);
  const linkedRead = useRef<{ sequence: number; controller: AbortController | null } | null>(null);
  const needsRestore = useRef(true); const wantsLogout = useRef(false);
  const expectedSignout = useRef(false);
  const logoutBlocked = useRef(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const mutationAccount = useRef<string | null>(null);
  const mutationAttempts = useRef(new Map<string, { signature: string; key: string; requiresRefresh?: boolean }>());
  const authPending = useRef(new Set<Promise<unknown>>());

  const authCall = useCallback(async <T,>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    const cancel = () => cancelAccountAuth(client);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await abortable(Promise.allSettled([...authPending.current]), signal);
      if (signal.aborted) throw new Error('Cancelled');
      const task = operation();
      authPending.current.add(task);
      task.then(() => authPending.current.delete(task), () => authPending.current.delete(task));
      return await abortable(task, signal);
    } finally { signal.removeEventListener('abort', cancel); }
  }, [client]);

  const invalidate = useCallback(() => { generation.current++; pending.current?.abort(); cancelAccountAuth(client); }, [client]);
  const clearDetails = useCallback(() => { firstContractPage.current = null; failedCursor.current = undefined; setRows(null); setInvoice(null); setSupport(null); setNextCursor(null); setListError(''); }, []);
  const clearCustomerViews = useCallback(() => {
    clearDetails();
    supportList.current = null;
    invoiceList.current = null;
    notificationList.current = null;
    notificationReads.current.clear();
    notificationCursors.current.clear();
    listCursors.current.clear();
    supportMessageCursors.current.clear();
  }, [clearDetails]);
  const clear = useCallback(() => {
    clearCustomerViews();
    setSupportDrafts({});
    setAuthenticated(false);
    setSignedOut(false);
    setRestore(null);
    selected.current = { view: 'contracts' };
    setLinkNotice('');
    setBindingProblem(null);
    verifiedAccount.current = null;
    setConsumptionPreference(defaultConsumptionPreference);
    mutationAccount.current = null;
    mutationAttempts.current.clear();
  }, [clearCustomerViews]);
  const signOut = useCallback(async () => {
    if (expectedSignout.current) return;
    expectedSignout.current = true;
    try {
      cancelAccountAuth(client);
      // SDK login persists before resolving. Cleanup must follow that persistence,
      // including a native storage write already in progress when logout was pressed.
      await Promise.allSettled([...authPending.current]);
      if (client) {
        client.auth.stopAutoRefresh();
        const saved = savedLogout(client);
        await saved.begin().catch(() => undefined);
        // Revoking the session needs the network. Removing it from the phone does not.
        await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
        await saved.finish();
      }
      logoutBlocked.current = false;
      setLogoutFailed(false);
      setSignedOut(true);
    } catch {
      logoutBlocked.current = true;
      setLogoutFailed(true);
      setError('Sessionen kunde inte rensas helt. Försök logga ut igen.');
    } finally {
      needsRestore.current = false;
      wantsLogout.current = false;
      expectedSignout.current = false;
    }
  }, [client]);

  /** An interrupted logout is completed before any saved session is read. */
  const logoutSettled = useCallback(async (signal: AbortSignal) => {
    if (!client || !await abortable(savedLogout(client).pending(), signal)) return true;
    await signOut();
    return !logoutBlocked.current;
  }, [client, signOut]);

  const run = useCallback(async (next: CustomerView, sessionAction: (signal: AbortSignal) => Promise<Session | null>, reference?: string, cursor?: string, replaceRead = false, reload = false,
    link?: PendingCustomerAppLink & Pick<CustomerAppLinkState, 'isCurrent'>) => {
    if (!client || wantsLogout.current || expectedSignout.current || logoutBlocked.current || AppState.currentState !== 'active') return;
    if (inFlight.current) {
      if (!replaceRead || !replaceableRead.current || pending.current !== replaceableRead.current) return;
      replaceableRead.current.abort();
    }
    replaceableRead.current = null;
    setReadingList(false);
    inFlight.current = true; const attempt = ++generation.current;
    const controller = new AbortController(); pending.current = controller;
    const expectedAccount = link?.account ?? (reference ? verifiedAccount.current : null);
    const timeout = setTimeout(() => controller.abort(), 20000);
    failedCursor.current = undefined;
    const linkedPage = link && next === 'contracts' && reference ? firstContractPage.current : null;
    setBusy(true); setError(''); setListError(''); if (!cursor) clearDetails();
    if (!link) selected.current = { view: next, reference };
    setResource(next);
    let loadingList = false;
    let retryCursor = cursor;
    try {
      const session = await abortable(sessionAction(controller.signal), controller.signal);
      if (attempt !== generation.current || (link && !link.isCurrent(link.sequence))) return;
      if (!session) { clear(); setSignedOut(!logoutBlocked.current); return; }
      setSignedOut(false);
      const account = session.user?.id ?? null;
      if (expectedAccount && account !== expectedAccount) {
        clear();
        needsRestore.current = true;
        return 'mismatch';
      }
      if (next === 'supportDetail' && cursor && (!account || account !== verifiedAccount.current)) { clear(); return; }
      if (!account || account !== verifiedAccount.current) {
        if (cursor) {
          clearDetails();
          cursor = undefined;
          retryCursor = undefined;
        }
        supportList.current = null;
        invoiceList.current = null;
        notificationList.current = null;
        notificationReads.current.clear();
        notificationCursors.current.clear();
        supportMessageCursors.current.clear();
        setSupportDrafts({});
        verifiedAccount.current = account;
        setConsumptionPreference(defaultConsumptionPreference);
      }
      setAuthenticated(true);
      if (currentMode.current) return;
      if (link && link.expiresAt <= Date.now()) return 'missing';
      // Restore and link delivery race on startup. Reuse the just-rendered page
      // once, only after checking the restored session and destination account.
      if (linkedPage && linkedPage.account === account && linkedPage.until > Date.now()) {
        const matches = linkedPage.rows.filter(row => row.reference === reference);
        if (matches.length > 1) throw new Error('Ambiguous contract reference');
        if (matches.length === 1) {
          setRows(matches);
          selected.current = { view: next, reference };
          return 'opened';
        }
        if (!linkedPage.nextCursor) return 'missing';
        cursor = linkedPage.nextCursor;
        listCursors.current.add(cursor);
      }
      const cachedSupport = supportList.current;
      const cachedInvoices = invoiceList.current?.account === account ? invoiceList.current : null;
      if (next === 'invoices' && !cursor && !reload && cachedInvoices) {
        setRows(cachedInvoices.rows);
        setNextCursor(cachedInvoices.nextCursor);
        setListError(cachedInvoices.notice);
        return;
      }
      if (next === 'support' && !cursor && !reload && cachedSupport?.account === account) {
        setRows(cachedSupport.rows);
        setNextCursor(cachedSupport.nextCursor);
        return;
      }
      const cachedNotifications = notificationList.current?.account === account ? notificationList.current : null;
      if (next === 'notifications' && !cursor && !reload && cachedNotifications) {
        setRows(notificationRows(cachedNotifications.rows, notificationReads.current));
        setNextCursor(cachedNotifications.nextCursor);
        return;
      }
      loadingList = true;
      replaceableRead.current = controller;
      setReadingList(true);
      if (!cursor) listCursors.current.clear();
      // A linked contract may be beyond the first page. Keep all reads inside
      // the original account, cancellation and timeout boundary.
      for (;;) {
        const response = await abortable(fetchMobileCustomer(customerEndpoint(customerApi, customerViewPath(next, reference), cursor, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH), {
          headers: { Authorization: `Bearer ${session.access_token}` }, signal: controller.signal,
        }), controller.signal);
        if (attempt !== generation.current || controller.signal.aborted || (link && !link.isCurrent(link.sequence))) return;
        if (response.status === 401) {
          retryCursor = undefined;
          replaceableRead.current = null;
          setReadingList(false);
          clear();
          await signOut();
          if (link) return;
          throw new Error('expired');
        }
        if (link && response.status === 426) return 'deferred';
        if (response.status === 409) {
          const problem = await abortable(response.json().catch(() => null), controller.signal);
          if (attempt !== generation.current || controller.signal.aborted || (link && !link.isCurrent(link.sequence))) return;
          const binding = customerBindingProblem(response.status, problem?.code);
          if (binding) {
            clearCustomerViews();
            setBindingProblem(binding);
            return 'failed';
          }
        }
        const rejectedSupportPage = response.status === 400 && Boolean(cursor) && (next === 'support' || next === 'supportDetail');
        const missingSupportCase = response.status === 404 && next === 'supportDetail';
        const missingLinkedInvoice = response.status === 404 && next === 'invoiceDetail' && link;
        if (rejectedSupportPage || missingSupportCase || missingLinkedInvoice) {
          const failure = await abortable(response.json(), controller.signal);
          if (attempt !== generation.current || controller.signal.aborted || (link && !link.isCurrent(link.sequence))) return;
          if (missingLinkedInvoice && failure?.code === 'invoice_not_found') return 'missing';
          if (missingSupportCase && failure?.code === 'support_case_not_found') {
            if (link) return 'missing';
            clearDetails();
            supportList.current = null;
            supportMessageCursors.current.clear();
            selected.current = { view: 'support' };
            setResource('support');
            setListError('Ärendet hittades inte. Hämta ärendelistan igen.');
            return 'failed';
          }
          if (rejectedSupportPage && failure?.code === 'invalid_cursor') {
            setNextCursor(null);
            if (next === 'support') {
              supportList.current = null;
              setListError('Fler ärenden kunde inte hämtas. Hämta ärendelistan igen.');
            } else {
              setSupport(previous => previous && previous.reference === reference ? { ...previous, moreMessages: false } : previous);
              supportMessageCursors.current.clear();
              setListError('Fler meddelanden kunde inte hämtas. Hämta ärendet igen för att läsa om tråden.');
            }
            return 'failed';
          }
        }
        if (!response.ok) throw new Error('resource unavailable');
        const body = await abortable(response.json(), controller.signal);
        if (attempt !== generation.current || controller.signal.aborted || (link && !link.isCurrent(link.sequence))) return;
        setBindingProblem(null);
        if (next === 'invoiceDetail') {
          const detail = parseInvoiceDetail(body, reference!);
          setInvoice(detail);
          if (cachedInvoices) {
            invoiceList.current = { ...cachedInvoices, rows: cachedInvoices.rows.map(row =>
              row.reference === detail.reference ? invoiceDetailListRow(detail, row) : row) };
          }
        }
        else if (next === 'supportDetail') {
          let following = body.page?.nextCursor ?? null;
          if (following !== null && (typeof following !== 'string' || !following.trim() || following.length > 2048)) throw new Error('Invalid pagination');
          if (cursor) {
            const messages = parseSupportContinuation(body, reference!);
            supportMessageCursors.current.add(cursor);
            if (following && supportMessageCursors.current.has(following)) {
              following = null;
              setListError('Fler meddelanden kunde inte hämtas. Hämta ärendet igen för att läsa om tråden.');
            }
            setSupport(previous => previous && previous.reference === reference ? {
              ...previous,
              moreMessages: Boolean(following),
              messages: [...new Map([...previous.messages, ...messages].map(message => [message.reference, message])).values()]
                .sort((left, right) => Date.parse(left.createdAt ?? '') - Date.parse(right.createdAt ?? '')),
            } : previous);
          } else {
            supportMessageCursors.current.clear();
            setSupport(parseSupportDetail(body, reference!));
          }
          setNextCursor(following);
        }
        else {
          const parsed = parseCustomerRows(next, body);
          if (next === 'contracts' && reference) {
            const matches = parsed.filter(row => row.reference === reference);
            if (matches.length === 0) {
              const continuation = body.page?.nextCursor;
              if (!body.page?.hasMore && !continuation) return 'missing';
              if (body.page?.hasMore !== true || typeof continuation !== 'string' || !continuation.trim() ||
                  continuation.length > 2048 || listCursors.current.has(continuation) || listCursors.current.size >= 9) {
                throw new Error('Unverified contract continuation');
              }
              listCursors.current.add(continuation);
              cursor = continuation;
              continue;
            }
            if (matches.length !== 1) throw new Error('Contract reference could not be verified');
            setRows(matches);
            if (link) selected.current = { view: next, reference };
            return 'opened';
          }
          if (next === 'profile' && parsed.length === 1 && mutationAttempts.current.get('profile')?.requiresRefresh) {
            mutationAttempts.current.delete('profile');
          }
          const page = body.page;
          const paginated = paginatedViews.has(next);
          if (paginated && page && ![true, false, null].includes(page.hasMore)) throw new Error('Invalid pagination');
          if (paginated && page && (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || page.nextCursor.length > 2048))) throw new Error('Invalid pagination');
          if (paginated && page?.hasMore === true && !page.nextCursor) throw new Error('Incomplete pagination');
          let continuation = paginated && page?.hasMore !== false && typeof page?.nextCursor === 'string' && page.nextCursor !== cursor ? page.nextCursor : null;
          if (next === 'support' && account) {
            const previous = cursor && cachedSupport?.account === account ? cachedSupport.rows : [];
            const cases = [...new Map([...previous, ...parsed].map(row => [row.reference, row])).values()];
            supportList.current = { account, rows: cases, nextCursor: continuation };
            setRows(cases);
          } else if (next === 'invoices' && account) {
            const previous = cursor ? cachedInvoices : null;
            const invoices = new Map((previous?.rows ?? []).map(row => [row.reference, row]));
            const overlaps = new Set<string>();
            for (const row of parsed) {
              const prior = invoices.get(row.reference);
              if (!prior) invoices.set(row.reference, row);
              else if (Object.keys(row).some(key => row[key] !== prior[key])) overlaps.add(row.reference);
            }
            const verified = await verifyInvoiceOverlap(invoices, [...overlaps], session.access_token, controller.signal);
            if (attempt !== generation.current || controller.signal.aborted) return;
            if (verified.expired) { clear(); await signOut(); return; }

            const cursors = new Set(previous?.cursors);
            if (cursor) cursors.add(cursor);
            const loop = continuation !== null && cursors.has(continuation);
            if (loop) continuation = null;
            const notice = loop ? 'Fler fakturasidor kunde inte verifieras. Hämta listan igen.' : verified.unverified
              ? 'En del fakturor kunde inte kontrolleras. Senast bekräftade uppgifter visas.' : '';
            const listed = [...invoices.values()];
            invoiceList.current = { account, rows: listed, nextCursor: continuation, cursors, notice };
            setRows(listed);
            setListError(notice);
            if (verified.unverified && !loop) failedCursor.current = cursor;
          } else if (next === 'notifications') {
            if (!cursor) notificationCursors.current.clear();
            if (cursor) notificationCursors.current.add(cursor);
            if (continuation !== null && notificationCursors.current.has(continuation)) {
              continuation = null;
              setListError('Fler meddelandesidor kunde inte bekräftas. Hämta listan igen.');
            }
            const merged = [...new Map([...(cursor ? cachedNotifications?.rows ?? [] : []), ...notificationRows(parsed, notificationReads.current)]
              .map(row => [row.reference, row])).values()];
            if (account) notificationList.current = { account, rows: merged, nextCursor: continuation };
            setRows(merged);
          } else {
            if (next === 'contracts' && account) {
              firstContractPage.current = cursor ? null : { account, rows: parsed, nextCursor: continuation, until: Date.now() + 5000 };
            }
            if (cursor) listCursors.current.add(cursor);
            if (page?.hasMore && listCursors.current.has(page.nextCursor)) {
              continuation = null;
              setListError('Fler sidor kunde inte bekräftas. Hämta listan igen.');
            }
            setRows(previous => cursor ? [...new Map([...(previous ?? []), ...parsed].map(row => [row.reference, row])).values()] : parsed);
          }
          setNextCursor(continuation);
        }
        break;
      }
      if (link) selected.current = { view: next, reference };
      return 'opened';
    } catch (error) {
      if (attempt === generation.current) {
        failedCursor.current = retryCursor;
        const message = error instanceof LoginError ? error.message : 'Uppgifterna kunde inte hämtas. Kontrollera anslutningen och försök igen.';
        if (loadingList) setListError(message);
        else setError(message);
        return 'failed';
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        replaceableRead.current = null;
        setReadingList(false);
        if (wantsLogout.current) await signOut();
        inFlight.current = false; setBusy(false);
        if (needsRestore.current && AppState.currentState === 'active') setRestoreTick(v => v + 1);
      }
    }
  }, [client, clear, clearCustomerViews, clearDetails, signOut]);

  const readSession = useCallback(async (signal: AbortSignal) => {
    if (!verifiedAccount.current && !await logoutSettled(signal)) return null;
    const result = await authCall(() => client!.auth.getSession(), signal);
    if (signal.aborted) throw new Error('Cancelled');
    if (result.error) throw result.error;
    return result.data.session ?? null;
  }, [authCall, client, logoutSettled]);

  useEffect(() => {
    if (!client) return;
    const auth = client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        if (!expectedSignout.current) { generation.current++; pending.current?.abort(); }
        clear();
      } else if (session?.user?.id && verifiedAccount.current && session.user.id !== verifiedAccount.current) {
        invalidate();
        clear();
        needsRestore.current = true;
        setRestoreTick(value => value + 1);
      }
    });
    const listener = AppState.addEventListener('change', state => {
      setActive(state === 'active');
      if (state === 'active') {
        if (!expectedSignout.current && !logoutBlocked.current && !wantsLogout.current) {
          client.auth.startAutoRefresh(); needsRestore.current = true; setRestoreTick(v => v + 1);
        }
      } else {
        flushSupportDrafts();
        client.auth.stopAutoRefresh();
        generation.current++;
        pending.current?.abort();
        clearDetails();
        supportList.current = null;
        invoiceList.current = null;
        notificationList.current = null;
        supportMessageCursors.current.clear();
        if (currentMode.current) setAuthenticated(false);
      }
    });
    if (AppState.currentState === 'active') client.auth.startAutoRefresh();
    return () => { flushSupportDrafts(); invalidate(); client.auth.stopAutoRefresh(); auth.data.subscription.unsubscribe(); listener.remove(); };
  }, [client, clear, clearDetails, invalidate]);

  useEffect(() => {
    if (currentMode.current === consumption) return;
    currentMode.current = consumption;
    if (!client || wantsLogout.current || logoutBlocked.current || expectedSignout.current) return;
    if (consumption && replaceableRead.current) invalidate();
    if (!consumption && authenticated && !rows && !invoice && !support && !inFlight.current) {
      void run(selected.current.view, async signal => {
        const saved = await authCall(() => client.auth.getSession(), signal);
        if (saved.error) throw saved.error;
        return saved.data.session;
      }, selected.current.reference);
    }
  }, [consumption, client, invalidate, authenticated, rows, invoice, support, run, authCall]);

  useEffect(() => {
    if (!client || !needsRestore.current || inFlight.current || !active) return;
    needsRestore.current = false;
    let refused = false;
    setRestore('checking');
    void run(selected.current.view, async signal => {
      if (!await logoutSettled(signal)) return null;
      const saved = await authCall(() => client.auth.getSession(), signal);
      if (signal.aborted) throw new Error('Cancelled');
      if (saved.error) throw saved.error;
      if (!saved.data.session) return null;
      // SecureStore may survive reinstall: stored values alone never show customer data.
      const refreshed = await authCall(() => client.auth.refreshSession(), signal);
      if (signal.aborted) throw new Error('Cancelled');
      if (isAuthRetryableFetchError(refreshed.error)) throw refreshed.error;
      if (refreshed.error || !refreshed.data.session) { refused = true; clear(); await signOut(); throw new Error('invalid session'); }
      return refreshed.data.session;
    }, selected.current.reference).then(outcome => { if (outcome === 'failed' && !refused) setRestore('failed'); });
  }, [client, active, restoreTick, run, clear, signOut, authCall, logoutSettled]);

  const link = customerLinks?.pending;
  const bindLink = customerLinks?.bind;
  const resolveLink = customerLinks?.resolve;
  const isCurrentLink = customerLinks?.isCurrent;
  useEffect(() => {
    const candidate = linkedRead.current;
    if (candidate && candidate.sequence !== link?.sequence) {
      if (candidate.controller && pending.current === candidate.controller && inFlight.current) invalidate();
      linkedRead.current = null;
    }
    const account = verifiedAccount.current;
    if (!link || isChargingAppTarget(link.target) || !active || !authenticated || !account || consumption || !bindLink || !resolveLink || !isCurrentLink || busy || inFlight.current) return;
    const openInbox = () => {
      setLinkNotice('Länken kunde inte öppnas. Inkorgen visas.');
      resolveLink(link.sequence);
      void run('notifications', readSession);
    };
    if (link.account && link.account !== account) {
      setLinkNotice('Länken kunde inte öppnas för det aktuella kundkontot.');
      resolveLink(link.sequence);
      return;
    }
    if (link.expiresAt <= Date.now()) { openInbox(); return; }
    if (!link.account) { bindLink(link.sequence, account); return; }
    if (linkedRead.current?.sequence === link.sequence) return;
    setLinkNotice('');
    const reference = 'reference' in link.target ? link.target.reference : undefined;
    const task = run(linkedViews[link.target.section], readSession, reference, undefined, false, true, { ...link, isCurrent: isCurrentLink });
    linkedRead.current = { sequence: link.sequence, controller: pending.current };
    void task.then(outcome => {
      if (linkedRead.current?.sequence !== link.sequence || !isCurrentLink(link.sequence)) return;
      if (outcome === 'failed' || outcome === 'deferred') return;
      linkedRead.current = null;
      if (outcome === 'missing') { openInbox(); return; }
      if (outcome === 'mismatch') setLinkNotice('Länken kunde inte öppnas för det aktuella kundkontot.');
      if (outcome === 'opened' || outcome === 'mismatch') resolveLink(link.sequence);
    });
  }, [active, authenticated, bindLink, busy, consumption, invalidate, isCurrentLink, link, linkRetry, readSession, resolveLink, run]);

  const login = (email: string, password: string) => run('contracts', async signal => {
    if (!await logoutSettled(signal)) return null;
    const result = await authCall(() => client!.auth.signInWithPassword({ email: email.trim(), password }), signal);
    if (signal.aborted) throw new Error('Cancelled');
    if (result.error || !result.data.session) { clear(); await signOut(); throw loginError(result.error); }
    if (AppState.currentState === 'active' && !wantsLogout.current) client!.auth.startAutoRefresh();
    return result.data.session;
  });
  const select = (next: CustomerView, reference?: string, cursor?: string, replaceRead = false, reload = false) => run(next, readSession, reference, cursor, replaceRead, reload);
  const switchView = (next: CustomerView) => {
    if (link) resolveLink?.(link.sequence);
    setLinkNotice('');
    return select(next, undefined, undefined, true);
  };
  const loadMore = () => nextCursor && (paginatedViews.has(resource) || resource === 'supportDetail') ? select(resource, selected.current.reference, nextCursor) : Promise.resolve();
  const retry = () => {
    if (!authenticated && restore === 'failed') {
      needsRestore.current = true;
      setRestoreTick(value => value + 1);
      return;
    }
    if (link && linkedRead.current?.sequence === link.sequence && !inFlight.current) {
      linkedRead.current = null;
      setLinkRetry(value => value + 1);
      return;
    }
    return select(selected.current.view, selected.current.reference, failedCursor.current, false, true);
  };
  const openDocument = async (invoiceRef: string | null, documentRef: string, open: ((url: string) => Promise<unknown>) | null,
    version?: string, archiveDigest?: string) => {
    if (!client || inFlight.current || AppState.currentState !== 'active') return;
    if (archiveDigest === undefined && ![...(invoiceRef ? [invoiceRef] : []), documentRef].every(ref => /^[A-Za-z0-9_-]{1,240}$/.test(ref))) { setError('Ogiltig dokumentreferens.'); return; }
    inFlight.current = true; const attempt = ++generation.current;
    const controller = new AbortController(); pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20000); setBusy(true); setError('');
    try {
      const saved = await authCall(() => client.auth.getSession(), controller.signal);
      if (attempt !== generation.current || controller.signal.aborted || AppState.currentState !== 'active') return;
      if (isAuthRetryableFetchError(saved.error)) { clearDetails(); throw saved.error; }
      if (saved.error || !saved.data.session) { clear(); await signOut(); throw new Error('expired'); }
      if (verifiedAccount.current && saved.data.session.user?.id !== verifiedAccount.current) {
        clear(); needsRestore.current = true; setRestoreTick(value => value + 1); return;
      }
      if (archiveDigest !== undefined) {
        const current = () => attempt === generation.current && !controller.signal.aborted && AppState.currentState === 'active' &&
          Boolean(verifiedAccount.current) && saved.data.session?.user.id === verifiedAccount.current;
        if (!current()) return;
        const base = customerEndpoint(customerApi, 'archive', undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH);
        const result = await abortable(fetchMobileCustomer(archivePdfPath(base, documentRef), {
          headers: { Authorization: `Bearer ${saved.data.session.access_token}`, Accept: 'application/pdf' },
          redirect: 'error', signal: controller.signal,
        }), controller.signal);
        if (!current()) return;
        if (result.status === 401) { clear(); await signOut(); throw new Error('expired'); }
        const bytes = await abortable(verifiedArchiveBytes(result, documentRef, archiveDigest), controller.signal);
        if (current()) await shareArchivePdf(bytes, current);
        return;
      }
      if (!open) throw new Error('Missing document opener');
      const url = new URL(customerEndpoint(customerApi, invoiceRef ? `invoices/${encodeURIComponent(invoiceRef)}/documents/${encodeURIComponent(documentRef)}` : `documents/${encodeURIComponent(documentRef)}/open`, undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH));
      if (version !== undefined) url.searchParams.set('version', version);
      const response = await abortable(fetchMobileCustomer(url.href, {
        headers: { Authorization: `Bearer ${saved.data.session.access_token}` }, signal: controller.signal,
      }), controller.signal);
      if (attempt !== generation.current || controller.signal.aborted) return;
      if (response.status === 401) { clear(); await signOut(); throw new Error('expired'); }
      if (!response.ok) throw new Error('document unavailable');
      const documentUrl = parseDocumentLink(await abortable(response.json(), controller.signal), documentRef, invoiceRef ? 'invoiceDocument' : 'customerDocument', version);
      if (attempt === generation.current && !controller.signal.aborted && AppState.currentState === 'active') await open(documentUrl);
    } catch { if (attempt === generation.current) { if (controller.signal.aborted) clearDetails(); setError('Dokumentet kunde inte öppnas. Hämta dokumentlistan eller fakturan igen och försök på nytt.'); } }
    finally {
      clearTimeout(timeout); if (wantsLogout.current) await signOut();
      inFlight.current = false; setBusy(false);
      if (needsRestore.current && AppState.currentState === 'active') setRestoreTick(v => v + 1);
    }
  };
  const openArchive = (row: CustomerRow) => {
    if (resource !== 'archive' || !rows?.includes(row) || row.archiveStatus !== 'archived_unverified' ||
        typeof row.verification !== 'string' || typeof row.digest !== 'string') return;
    return openDocument(null, row.verification, null, undefined, row.digest);
  };
  const submitWrite = async (suffix: string, input: Record<string,string>, applyReceipt?: (data: Record<string, unknown>, account: string) => void,
    finalizeReceipt?: (account: string) => Promise<void>) => {
    if (!client || inFlight.current || AppState.currentState !== 'active') return null;
    inFlight.current = true; const attempt = ++generation.current;
    const controller = new AbortController(); pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20000); setBusy(true); setError('');
    try {
      const saved = await authCall(() => client.auth.getSession(), controller.signal);
      if (attempt !== generation.current || controller.signal.aborted || AppState.currentState !== 'active') return null;
      if (isAuthRetryableFetchError(saved.error)) { clearDetails(); throw saved.error; }
      if (!saved.data.session || saved.error) {clear();await signOut();throw new Error('login');}
      const account = saved.data.session.user?.id;
      if (!account || (verifiedAccount.current && verifiedAccount.current !== account)) {
        clear();
        needsRestore.current = true;
        setError('Kontot har ändrats. Hämta kunduppgifterna igen innan du sparar.');
        return null;
      }
      if (mutationAccount.current !== account) {
        mutationAttempts.current.clear();
        mutationAccount.current = account;
      }
      const signature = JSON.stringify(input);
      const url = customerEndpoint(customerApi, suffix, undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH);
      const persistent = suffix.startsWith('support') || suffix === 'notifications/read'
        ? await abortable(beginMobileWriteAttempt(brand, account, url, signature), controller.signal) : null;
      if (attempt !== generation.current || controller.signal.aborted || AppState.currentState !== 'active') return null;
      const previous = mutationAttempts.current.get(suffix);
      if (previous?.requiresRefresh) {
        setError('Profilen har ändrats. Hämta profilen igen innan du sparar.');
        return null;
      }
      const currentAttempt = previous?.signature === signature
        ? previous
        : { signature, key: `support-${Date.now()}-${Math.random().toString(36).slice(2)}` };
      if (!persistent) mutationAttempts.current.set(suffix, currentAttempt);
      const response = await abortable(fetchMobileCustomer(url, { method: 'POST', signal: controller.signal,
        headers: { Authorization: `Bearer ${saved.data.session.access_token}`, 'Content-Type': 'application/json', 'Idempotency-Key': persistent?.key ?? currentAttempt.key },
        body: signature,
      }), controller.signal);
      if (attempt !== generation.current || controller.signal.aborted) return null;
      if (response.status === 401) { clear(); await signOut(); throw new Error('login'); }
      if ((suffix === 'move-in' || suffix === 'move-out') && [400, 409, 422].includes(response.status)) {
        setError(response.status === 409
          ? suffix === 'move-in' ? 'Teckningen är inte tillgänglig. Kontrollera kundkontot och försök igen.' : 'Kontrollera anläggningen och tidigare kvitton innan du gör en ny anmälan.'
          : 'Kontrollera flyttdatumet och försök igen.');
        return null;
      }
      if (suffix === 'profile' && (response.status === 400 || response.status === 422)) { setError('Kontrollera telefonnumrets format.'); return null; }
      if (suffix.startsWith('support') && [400, 403, 404, 409, 422].includes(response.status)) {
        const failure = await abortable(response.json(), controller.signal).catch(() => null);
        if (attempt !== generation.current || controller.signal.aborted) return null;
        if (failure?.code === 'support_case_closed') { setError('Ärendet är avslutat. Skapa ett nytt ärende om du behöver hjälp.'); return null; }
        if (response.status === 403 || response.status === 404) { setError('Ärendet eller fakturan kunde inte hittas.'); return null; }
        if (response.status === 400 || response.status === 422) { setError('Kontrollera rubrik, kategori och meddelande.'); return null; }
      }
      if (response.status === 409) {
        if (suffix === 'profile') {
          const conflict = await abortable(response.json(), controller.signal).catch(() => null);
          if (attempt !== generation.current || controller.signal.aborted) return null;
          if (conflict?.code === 'profile_version_conflict') {
            mutationAttempts.current.set(suffix, { ...currentAttempt, requiresRefresh: true });
            setError('Profilen har ändrats. Hämta profilen igen innan du sparar.');
            return null;
          }
        }
        setError('Begäran behöver kontrolleras. Hämta senaste uppgifterna igen innan du ändrar innehållet eller försöker på nytt.');
        return null;
      }
      if (response.status === 429) { setError('För många försök. Vänta en stund och försök igen med samma uppgifter.'); return null; }
      if (!response.ok) throw new Error('support');
      const body = await abortable(response.json(), controller.signal);
      if (body?.data?.accepted !== true || suffix === 'notifications/read' && (
        typeof body.data.readAt !== 'string' || !Number.isFinite(Date.parse(body.data.readAt)) ||
        (body.data.reference !== undefined && body.data.reference !== input.reference))) throw new Error('response');
      if (attempt !== generation.current || controller.signal.aborted) return null;
      applyReceipt?.(body.data, account);
      mutationAttempts.current.delete(suffix);
      if (persistent) {
        // Keep the attempt key until a confirmed support draft is removed durably.
        const complete = finalizeReceipt ? finalizeReceipt(account).then(() => persistent.confirm()) : persistent.confirm();
        await abortable(complete, controller.signal).catch(() => undefined);
      }
      if (suffix === 'profile' && selected.current.view === 'profile') {
        if (body.data.projectionPending === true) setError('Telefonnumret sparades. Visningen på Mina sidor uppdateras.');
        try {
          const profile = await abortable(fetchMobileCustomer(customerEndpoint(customerApi, 'profile', undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH), {
            headers: { Authorization: `Bearer ${saved.data.session.access_token}` },
            signal: controller.signal,
            cache: 'no-store',
          }), controller.signal);
          if (attempt !== generation.current || controller.signal.aborted) return null;
          if (profile.status === 401) {
            clear();
            await signOut();
            return null;
          }
          if (!profile.ok) throw new Error('Profile refresh failed');
          const rows = parseCustomerRows('profile', await abortable(profile.json(), controller.signal));
          if (attempt !== generation.current || controller.signal.aborted) return null;
          setRows(rows);
        } catch {
          if (attempt !== generation.current) return null;
          setError('Telefonnumret sparades. Profilen kunde inte hämtas på nytt.');
        }
      }
      return {payload:body.data as Record<string,unknown>,epoch:attempt};
    } catch { if (attempt === generation.current) { if (controller.signal.aborted) clearDetails(); setError('Kunde inte bekräfta att ändringen sparats. Försök igen med samma innehåll för att undvika dubbletter.'); } return null; }
    finally { clearTimeout(timeout); if (wantsLogout.current) await signOut(); inFlight.current = false; setBusy(false); if (needsRestore.current && AppState.currentState === 'active') setRestoreTick(v => v + 1); }
  };
  const submitMove = async (date: string, facility?: string) => {
    const owner = verifiedAccount.current;
    if (!owner || (facility !== undefined && (!facility || resource !== 'sites' || !rows?.some(row => row.reference === facility)))) return null;
    const result = await submitWrite(facility ? 'move-out' : 'move-in', facility ? { date, facilityReference: facility } : { date }, data => {
      if (data.date !== date || (facility
        ? data.facilityReference !== facility || !(data.status === 'pending' ||
          (data.status === 'submitted' && typeof data.reference === 'string' && data.reference.trim() && data.reference.length <= 240))
        : data.status !== 'checkout_required')) throw new Error('Unconfirmed move');
    });
    if (!result || result.epoch !== generation.current || owner !== verifiedAccount.current || AppState.currentState !== 'active') return null;
    if (!facility) return 'checkout_required';
    return result.payload.status === 'pending' ? 'Anmälan väntar på kvitto. Försök igen med samma uppgifter.'
      : 'Utflyttning anmäld för ' + date + '. Kvitto ' + result.payload.reference + '.';
  };
  const submitSupport = async (title: string, message: string, reference?: string, category?: SupportCategory, invoiceReference?: string) => {
    const suffix = reference ? `support/${encodeURIComponent(reference)}/messages` : 'support';
    const draftKey = reference ? `case:${reference}` : invoiceReference ? `invoice:${invoiceReference}` : 'new';
    const result = await submitWrite(suffix, reference ? { message } : {
      title, message, ...(category ? { category } : {}), ...(invoiceReference ? { invoiceReference } : {}),
    }, (data, account) => {
      if (reference && data.message !== undefined) {
        const saved = parseSupportMessage(data.message);
        if (data.caseReference !== reference || saved.author !== 'customer' || saved.kind !== 'message') throw new Error('Invalid reply receipt');
        if (verifiedAccount.current === account && selected.current.view === 'supportDetail' && selected.current.reference === reference) {
          setSupport(previous => previous && previous.reference === reference && !previous.messages.some(item => item.reference === saved.reference)
            ? { ...previous, messages: [...previous.messages, saved] } : previous);
        }
      } else if (!reference && data.supportCase !== undefined) {
        const [saved] = parseCustomerRows('support', { data: { support: [data.supportCase] } });
        if (!/^[A-Za-z0-9_-]{1,240}$/.test(saved.reference) || !saved.title ||
            !['received', 'in_progress', 'resolved', 'closed'].includes(String(saved.status))) throw new Error('Invalid case receipt');
        if (verifiedAccount.current === account) {
          const cached = supportList.current;
          if (cached?.account === account) {
            const cases = [saved, ...cached.rows.filter(row => row.reference !== saved.reference)];
            supportList.current = { ...cached, rows: cases };
            if (selected.current.view === 'support') setRows(cases);
          } else if (selected.current.view === 'support') {
            setRows(previous => [saved, ...(previous ?? []).filter(row => row.reference !== saved.reference)]);
          }
        }
      }
    }, account => removeSupportDraft(brand, account, draftKey));
    return Boolean(result && result.epoch === generation.current);
  };
  const updatePhone = async (phone:string) => {const result=await submitWrite('profile',{phone});return Boolean(result&&result.epoch===generation.current);};
  const markNotificationRead = async (reference:string) => {
    const result=await submitWrite('notifications/read',{reference});
    if(!result||result.epoch!==generation.current)return false;
    const data=result.payload;
    if(typeof data.readAt!=='string'||!Number.isFinite(Date.parse(data.readAt))){setError('Lässtatusen kunde inte bekräftas. Hämta meddelandena igen.');return false;}
    notificationReads.current.set(reference, data.readAt);
    setRows(previous=>previous?.map(row=>row.reference===reference?{...row,status:'read',readAt:data.readAt as string}:row)??null);
    return true;
  };
  const openNotificationTarget = (row: CustomerRow) => {
    const target = notificationAppTarget(row.entityType, row.entityId);
    const account = verifiedAccount.current;
    if (target && account && AppState.currentState === 'active') customerLinks?.open(target, account);
  };
  const updatePush = useCallback(async (account: string, registration: PushRegistration): Promise<boolean> => {
    if (!client || verifiedAccount.current !== account || AppState.currentState !== 'active') return false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4_000);
    try {
      const session = await readSession(controller.signal);
      if (!session || session.user?.id !== account || verifiedAccount.current !== account || controller.signal.aborted) return false;
      const response = await abortable(fetchMobileCustomer(customerEndpoint(customerApi, 'push/installation', undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH), {
        method: 'POST', signal: controller.signal, headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(registration),
      }), controller.signal);
      const receipt = response.ok && await abortable(response.json(), controller.signal);
      return !controller.signal.aborted && verifiedAccount.current === account && receipt?.accepted === true;
    } catch { return false; }
    finally { clearTimeout(timeout); }
  }, [client, readSession]);
  const resolvePushTarget = useCallback(async (account: string, reference: string, signal: AbortSignal): Promise<CustomerAppTarget | null | undefined> => {
    if (!client || verifiedAccount.current !== account || !isPushMessageReference(reference)) return;
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 8_000);
    const cancel = () => request.abort();
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    try {
      const session = await readSession(request.signal);
      if (!session || session.user?.id !== account || request.signal.aborted || verifiedAccount.current !== account) return;
      const response = await abortable(fetchMobileCustomer(customerEndpoint(customerApi, `push/message/${reference}`, undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH), {
        signal: request.signal, cache: 'no-store', headers: { Authorization: `Bearer ${session.access_token}` },
      }), request.signal);
      if (response.status === 401 || response.status === 426 || verifiedAccount.current !== account) return;
      if (!response.ok) return null;
      const body = await abortable(response.json(), request.signal);
      if (verifiedAccount.current !== account || request.signal.aborted) return;
      return typeof body?.target?.section === 'string'
        ? customerAppTarget(body.target.section, typeof body.target.reference === 'string' ? body.target.reference : undefined) : null;
    } catch { return signal.aborted ? undefined : null; }
    finally { clearTimeout(timeout); signal.removeEventListener('abort', cancel); }
  }, [client, readSession]);
  const logout = () => {
    needsRestore.current = false; wantsLogout.current = true; logoutBlocked.current = true;
    generation.current++; pending.current?.abort(); clear(); setError('');
    if (!inFlight.current && !expectedSignout.current) { setBusy(true); void signOut().finally(() => setBusy(false)); }
  };
  const readConsumption = useCallback(async (kind: 'sites' | 'consumption', query: Record<string, string>, signal: AbortSignal): Promise<unknown> => {
    if (!client || AppState.currentState !== 'active') throw new Error('Login required');
    const epoch = generation.current;
    let saved;
    try { saved = await authCall(() => client.auth.getSession(), signal); }
    catch (error) { if (epoch === generation.current) clearDetails(); throw error; }
    if (signal.aborted || epoch !== generation.current) throw new Error('Cancelled');
    if (isAuthRetryableFetchError(saved.error)) { clearDetails(); throw saved.error; }
    if (saved.error || !saved.data.session) { clear(); await signOut(); throw new Error('Login required'); }
    if (verifiedAccount.current && saved.data.session.user?.id !== verifiedAccount.current) {
      clear();
      needsRestore.current = true;
      setRestoreTick(value => value + 1);
      throw new Error('Account changed');
    }
    const url = new URL(customerEndpoint(customerApi, kind, undefined, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH));
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await abortable(fetchMobileCustomer(url.href, { headers: { Authorization: `Bearer ${saved.data.session.access_token}`,
      ...(kind === 'consumption' ? { Accept: DAILY_CONSUMPTION_MEDIA_TYPE } : {}),
    }, signal }), signal);
    if (signal.aborted || epoch !== generation.current || AppState.currentState !== 'active') throw new Error('Cancelled');
    if (response.status === 401) { clear(); await signOut(); throw new Error('Login required'); }
    if (!response.ok) {
      const problem = await abortable(response.json().catch(() => null), signal);
      const binding = customerBindingProblem(response.status, problem?.code);
      if (binding && !signal.aborted && epoch === generation.current) {
        setBindingProblem(binding);
        throw new ConsumptionReadError('binding_unverified');
      }
      throw consumptionReadError(response.status, problem?.code, response.headers?.get('Retry-After') ?? null);
    }
    const body: unknown = await abortable(response.json(), signal);
    if (signal.aborted || epoch !== generation.current || AppState.currentState !== 'active') throw new Error('Cancelled');
    setBindingProblem(null);
    return body;
  }, [client, clear, clearDetails, signOut, authCall]);
  const readPrivateCharging = useCallback(async (resource: string, query: {account?:string; cursor?:string; subscription?:string}, signal: AbortSignal, plan?:object):
    Promise<{data:unknown} | {error:ChargingReadError; invalidCursor?:true}> => {
    const account = verifiedAccount.current;
    const epoch = generation.current;
    const current = () => !signal.aborted && epoch === generation.current
      && verifiedAccount.current === account && AppState.currentState === 'active';
    if (!account || !current()) throw new Error('Login required');
    const session = await readSession(signal);
    if (!session || session.user.id !== account || !current()) throw new Error('Login required');
    const url = new URL(customerEndpoint(customerApi, resource, query.cursor, process.env.EXPO_PUBLIC_CUSTOMER_API_PATH));
    if (query.account) url.searchParams.set('account', query.account);
    if (query.subscription) url.searchParams.set('subscription', query.subscription);
    const response = await abortable(fetchMobileCustomer(url.href, {
      ...(plan ? {method:'POST',body:JSON.stringify(plan)} : {}),
      headers: { Authorization: `Bearer ${session.access_token}`, ...(plan ? {'Content-Type':'application/json'} : {}) }, cache: 'no-store', signal,
    }), signal);
    if (!current()) throw new Error('Cancelled');
    if (response.status === 401) {
      clear();
      await signOut();
      throw new Error('Login required');
    }
    if (response.status === 403) return {error:'denied'};
    if (response.status === 409) return {error:'link'};
    const cursorError = response.status === 400 && isChargingOverviewId(query.account) && (
      (resource === 'charging/overview' && isChargingCursor(query.cursor)) ||
      (resource === 'charging/invoices' && isChargingInvoiceCursor(query.cursor))
    );
    if (cursorError || response.status === 404) {
      const problem = await abortable(response.json().catch(() => null), signal);
      if (!current()) throw new Error('Cancelled');
      if (cursorError && problem?.code === 'charging_cursor_invalid') return {error:'unavailable',invalidCursor:true};
      return {error:response.status === 404 && problem?.code === 'charging_item_not_found' ? 'denied' : 'unavailable'};
    }
    if (!response.ok) return {error:'unavailable'};
    const body = await abortable(response.json(),signal);
    if (!current()) throw new Error('Cancelled');
    return {data:body?.data?.charging};
  },[clear,readSession,signOut]);

  const planEnergy = useCallback(async (input:object,signal:AbortSignal)=>{
    const result=await readPrivateCharging('charging/plan',{},signal,input);
    if('error' in result)throw Error('Plan unavailable');
    return result.data;
  },[readPrivateCharging]);
  const readCharging = useCallback<ChargingRead>(async (query, signal) => {
    const result = await readPrivateCharging('charging/overview', query, signal);
    if ('data' in result) return {data:parseChargingOverview(result.data, query.account)};
    return result.invalidCursor ? {error:'invalid_cursor'} : result;
  }, [readPrivateCharging]);

  const readChargingOrders = useCallback<ChargingOrdersRead>(async (query, signal) => {
    const result = await readPrivateCharging('charging/orders', query, signal);
    return 'data' in result ? {data:parseChargingOrders(result.data, query.account)} : result;
  }, [readPrivateCharging]);

  const readChargingInvoices = useCallback<ChargingInvoicesRead>(async (query,signal) => {
    const {account,cursor} = query;
    if ((account !== undefined && !isChargingOverviewId(account)) ||
      (cursor !== undefined && (!account || !isChargingInvoiceCursor(cursor)))) throw new Error('Invalid charging invoice query');
    const result = await readPrivateCharging('charging/invoices',query,signal);
    if ('data' in result) return {data:parseChargingInvoices(result.data,account,cursor)};
    return result.invalidCursor ? {error:'invalid_cursor'} : result;
  },[readPrivateCharging]);

  const readChargingVehicles = useCallback<ChargingVehiclesRead>(async (query, signal) => {
    const result = await readPrivateCharging('charging/vehicles', query, signal);
    return 'data' in result ? {data:parseChargingVehicles(result.data, query.account)} : result;
  }, [readPrivateCharging]);

  const readChargingFleetCosts = useCallback<ChargingFleetCostsRead>(async (query, signal) => {
    const result = await readPrivateCharging('charging/roaming-cost-periods', query, signal);
    return 'data' in result ? {data:parseChargingFleetCosts(result.data, query.account)} : result;
  }, [readPrivateCharging]);

  const readChargingFleetVehicleCosts = useCallback<ChargingFleetVehicleCostsRead>(async (query, signal) => {
    if (!isChargingFleetMonth(query.month)) throw new Error('Invalid charging fleet cost period');
    const result = await readPrivateCharging(`charging/roaming-cost-periods/${query.month}/vehicle-totals`, query, signal);
    return 'data' in result ? {data:parseChargingFleetVehicleCosts(result.data, query.account, query.month)} : result;
  }, [readPrivateCharging]);

  const readChargingFleetUnassignedCosts = useCallback<ChargingFleetUnassignedCostsRead>(async (query,signal) => {
    if (!isChargingFleetMonth(query.month)) throw new Error('Invalid charging fleet cost period');
    const result = await readPrivateCharging(`charging/roaming-cost-periods/${query.month}/unassigned`,query,signal);
    return 'data' in result ? {data:parseChargingFleetUnassignedCosts(result.data,query.account,query.month)} : result;
  }, [readPrivateCharging]);

  const readChargingHomeSettlements = useCallback<ChargingHomeSettlementsRead>(async (query, signal) => {
    if (!isChargingOverviewId(query.account) || !isChargingOverviewId(query.subscription) ||
      (query.cursor !== undefined && !isChargingMonth(query.cursor))) throw new Error('Invalid home settlement query');
    const result = await readPrivateCharging('charging/home-settlements', query, signal);
    return 'data' in result ? {data:parseChargingHomeSettlements(result.data, query.account, query.subscription)} : result;
  }, [readPrivateCharging]);

  const readChargingDetail = useCallback<ChargingDetailRead>(async (target, signal) => {
    const result = await readPrivateCharging(chargingDetailResource(target), {}, signal);
    return 'data' in result ? {data:parseChargingDetail(result.data, target)} : result;
  }, [readPrivateCharging]);

  const account = authenticated ? verifiedAccount.current : null;
  const draftKey = resource === 'support' ? 'new' : support ? `case:${support.reference}` : invoice ? `invoice:${invoice.reference}` : null;
  useEffect(() => {
    if (!active || !account || !draftKey) return;
    let current = true;
    void loadSupportDraft(brand, account, draftKey).then(draft => {
      if (!current || verifiedAccount.current !== account || !draft) return;
      setSupportDrafts(previous => Object.hasOwn(previous, draftKey) ? previous : { ...previous, [draftKey]: draft });
    }).catch(() => undefined);
    return () => { current = false; };
  }, [account, active, brand, draftKey]);
  const saveSupportDraft = (key: string, draft: SupportDraft) => {
    if (!account || verifiedAccount.current !== account) return;
    setSupportDrafts(previous => ({ ...previous, [key]: draft }));
    queueSupportDraft(brand, account, key, draft);
  };
  return { configured: Boolean(client), authenticated, signedOut, restore: authenticated || signedOut || logoutFailed ? null : restore, account, updatePush, resolvePushTarget, busy, navigationBlocked: busy && !readingList, logoutFailed, rows, invoice, support, resource, error: error || (consumption ? '' : listError), bindingProblem, active, linkNotice, login, select, switchView, retry, openDocument, openArchive, submitMove, submitSupport, supportDrafts, saveSupportDraft, updatePhone, markNotificationRead, openNotificationTarget, nextCursor, loadMore, logout, readConsumption, planEnergy, readCharging, readChargingOrders, readChargingInvoices, readChargingVehicles, readChargingFleetCosts, readChargingFleetVehicleCosts, readChargingFleetUnassignedCosts, readChargingHomeSettlements, readChargingDetail, consumptionPreference, setConsumptionPreference };
}
