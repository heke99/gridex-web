export const pushInboxKind = 'gridex_customer_inbox';
export const pushChannelId = 'gridex-meddelanden';
export const pushLockScreenTitle = 'Gridex El';
export const pushLockScreenBody = 'Du har ett nytt meddelande i Mina sidor.';

export type PushRegistration = { installationId: string; generation: number; token: string | null; channel: 'preview' | 'store'; platform: 'ios' | 'android' };

export function parsePushRegistration(input: unknown): PushRegistration | null {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 5) return null;
  const { installationId, generation, token, channel, platform } = input as Record<string, unknown>;
  if (typeof installationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(installationId) ||
    typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 1 ||
    (token !== null && (typeof token !== 'string' || !/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{20,128}\]$/.test(token))) ||
    (channel !== 'preview' && channel !== 'store') || (platform !== 'ios' && platform !== 'android')) return null;
  return { installationId, generation, token, channel, platform };
}

export const isPushMessageReference = (value: unknown): value is string => typeof value === 'string' && /^notification_web_[a-f0-9]{32}$/.test(value);

export function pushMessageReference(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const { kind, schema, reference } = data as Record<string, unknown>;
  return kind === pushInboxKind && schema === 1 && isPushMessageReference(reference) ? reference : null;
}
