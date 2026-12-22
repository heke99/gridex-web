import 'react-native-url-polyfill/auto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { secureSessionStorage } from './secureSessionStorage';
import { createAccountFetch } from './accountFetch';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const customerApi = process.env.EXPO_PUBLIC_CUSTOMER_API_URL;
export const customerWebOrigin = process.env.EXPO_PUBLIC_CONTRACT_WEB_ORIGIN ?? customerApi;
const validUrl = (value?: string) => { try { const u = new URL(value ?? ''); return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && u.pathname === '/'; } catch { return false; } };
function publicKey(value?: string) {
  if (!value) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true;
  try {
    const part = value.split('.')[1];
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon';
  } catch { return false; }
}
const clients = new Map<string, SupabaseClient>();
const cancellations = new WeakMap<SupabaseClient, () => void>();
type SavedLogout = { pending: () => Promise<boolean>; begin: () => Promise<void>; finish: () => Promise<void> };
const logouts = new WeakMap<SupabaseClient, SavedLogout>();
/** A logout is saved before it starts, and only forgotten once the session is gone from the phone. */
export const savedLogout = (client: SupabaseClient) => logouts.get(client)!;
export function cancelAccountAuth(client: SupabaseClient | null) { if (client) cancellations.get(client)?.(); }
export function createAccountClient(brand: string) {
  if (!validUrl(url) || !validUrl(customerApi) || !publicKey(key)) return null;
  const existing = clients.get(brand);
  if (existing) return existing;
  const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const storage = secureSessionStorage({
    getItemAsync: name => SecureStore.getItemAsync(name, options),
    setItemAsync: (name, value) => SecureStore.setItemAsync(name, value, options),
    deleteItemAsync: name => SecureStore.deleteItemAsync(name, options),
  }, brand);
  const storageKey = `sb-${new URL(url!).hostname.split('.')[0]}-auth-token`;
  const transport = createAccountFetch();
  const client = createClient(url!, key!, { global: { fetch: transport.fetch }, auth: {
    storage, storageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false,
  } });
  cancellations.set(client, transport.cancelPending);
  logouts.set(client, {
    pending: async () => await storage.getItem('logout-pending') !== null,
    begin: () => storage.setItem('logout-pending', 'true'),
    finish: async () => {
      for (const suffix of ['', '-code-verifier', '-user']) await storage.removeItem(storageKey + suffix);
      await storage.removeItem('logout-pending');
    },
  });
  clients.set(brand, client);
  return client;
}
