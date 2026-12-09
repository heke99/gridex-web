import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import * as SecureStore from 'expo-secure-store';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** Preserve an uncertain write across restarts without storing its text or customer reference. */
export async function beginMobileWriteAttempt(brand: string, account: string, endpoint: string, body: string) {
  const identity = encodeURIComponent(JSON.stringify([brand, account, endpoint, body]));
  const digest = bytesToHex(sha256(Uint8Array.from(identity, character => character.charCodeAt(0))));
  const storageKey = `gridex.write-attempt.v1.${digest}`;
  const existing = await SecureStore.getItemAsync(storageKey, options);
  const key = existing ?? `support-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  if (!existing) await SecureStore.setItemAsync(storageKey, key, options);
  return { key, confirm: () => SecureStore.deleteItemAsync(storageKey, options) };
}
