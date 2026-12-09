import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import * as SecureStore from 'expo-secure-store';
import { isSupportCategory, type SupportCategory } from '../../../packages/mobile-foundation/src/supportCategories';
import { secureSessionStorage } from './secureSessionStorage';

export type SupportDraft = { title: string; message: string; category: SupportCategory };
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const storage = secureSessionStorage({
  getItemAsync: key => SecureStore.getItemAsync(key, options),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, options),
  deleteItemAsync: key => SecureStore.deleteItemAsync(key, options),
}, 'gridex.support-draft.v1');
const pending = new Map<string, { draft: SupportDraft; cancel: () => void }>();

function storageKey(brand: string, account: string, context: string) {
  const value = encodeURIComponent(JSON.stringify([brand, account, context]));
  return bytesToHex(sha256(Uint8Array.from(value, character => character.charCodeAt(0))));
}

function commit(key: string, draft: SupportDraft) {
  return draft.title.trim() || draft.message.trim()
    ? storage.setItem(key, JSON.stringify(draft))
    : storage.removeItem(key);
}

function flush(key: string) {
  const queued = pending.get(key);
  if (!queued) return;
  queued.cancel();
  pending.delete(key);
  void commit(key, queued.draft).catch(() => undefined);
}

export function queueSupportDraft(brand: string, account: string, context: string, draft: SupportDraft) {
  const key = storageKey(brand, account, context);
  pending.get(key)?.cancel();
  const timer = setTimeout(() => flush(key), 350);
  pending.set(key, { draft, cancel: () => clearTimeout(timer) });
}

export function flushSupportDrafts() {
  for (const key of pending.keys()) flush(key);
}

export async function loadSupportDraft(brand: string, account: string, context: string): Promise<SupportDraft | null> {
  const key = storageKey(brand, account, context);
  const queued = pending.get(key);
  if (queued) return queued.draft;
  const raw = await storage.getItem(key);
  if (!raw) return null;
  const candidate = JSON.parse(raw) as Record<string, unknown>;
  if (candidate && typeof candidate.title === 'string' && candidate.title.length <= 180 &&
    typeof candidate.message === 'string' && candidate.message.length <= 8000 && isSupportCategory(candidate.category)) {
    return { title: candidate.title, message: candidate.message, category: candidate.category };
  }
  return null;
}

export function removeSupportDraft(brand: string, account: string, context: string) {
  const key = storageKey(brand, account, context);
  pending.get(key)?.cancel();
  pending.delete(key);
  return storage.removeItem(key);
}
