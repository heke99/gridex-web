import { pushChannelId, pushInboxKind, pushLockScreenBody, pushLockScreenTitle } from '@/packages/mobile-foundation/src/customerPush'
import { readBoundedBytes, retryAfterMilliseconds } from '@/lib/ops/httpSafety'

export const customerPushEnabled = () => process.env.GRIDEX_CUSTOMER_PUSH_ENABLED === 'true'
export function customerPushChannel() {
  const channel = process.env.GRIDEX_EXPO_PUSH_CHANNEL
  return channel === 'store' || channel === 'preview' ? channel : null
}
const expoApi = 'https://exp.host/--/api/v2/push'
const validTicket = /^[A-Za-z0-9._-]{1,128}$/
const minute = 60_000

type Claim = { id: string; claim: string; token: string | null; ticket: string | null; attempts: number; reference: string }
type Outcome = { state: 'queued' | 'ticketed' | 'handed_off' | 'failed' | 'unknown'; ticket?: string; next?: number; deactivate?: boolean; capacityRetry?: boolean }
type Dependencies = { seed: () => Promise<number>; claim: (receipts: boolean) => Promise<Claim[]>;
  finish: (job: Claim, outcome: Outcome) => Promise<void>; send: typeof fetch; signal: AbortSignal; accessToken?: string; now?: () => number }

function item(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

async function expoRequest(deps: Dependencies, endpoint: 'send' | 'getReceipts', body: unknown) {
  const response = await deps.send(`${expoApi}/${endpoint}`, {
    method: 'POST', redirect: 'error', signal: deps.signal,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json',
      ...(deps.accessToken ? { Authorization: `Bearer ${deps.accessToken}` } : {}) },
    body: JSON.stringify(body),
  })
  if (!response.ok) return { status: response.status, retry: retryAfterMilliseconds(response.headers.get('retry-after'), (deps.now ?? Date.now)()), data: undefined }
  const bytes = await readBoundedBytes(response, 128 * 1024, deps.signal)
  return { status: response.status, data: item(JSON.parse(new TextDecoder().decode(bytes)))?.data, retry: null }
}

export async function processCustomerPush(deps: Dependencies) {
  const now = deps.now ?? Date.now
  const seeded = await deps.seed()
  const counts = { seeded, ticketed: 0, handed_off: 0, queued: 0, failed: 0, unknown: 0 }
  async function complete(jobs: Claim[], result: (job: Claim, i: number) => Outcome) {
    const finished = await Promise.allSettled(jobs.map(async (job, index) => {
      const outcome = result(job, index)
      await deps.finish(job, outcome)
      counts[outcome.state]++
    }))
    if (finished.some(outcome => outcome.status === 'rejected')) throw new Error('Push result storage unavailable')
  }
  const receipts = await deps.claim(true)
  if (receipts.length) {
    let data: Record<string, unknown> | null = null
    try { data = item((await expoRequest(deps, 'getReceipts', { ids: receipts.map(job => job.ticket) })).data) }
    catch { /* Reconcile the existing ticket on the next run. */ }
    await complete(receipts, job => {
      const receipt = job.ticket ? item(data?.[job.ticket]) : null
      if (receipt?.status === 'ok') return { state: 'handed_off' }
      if (receipt?.status === 'error') return { state: 'failed', deactivate: item(receipt.details)?.error === 'DeviceNotRegistered' }
      return { state: 'ticketed', next: now() + 5 * minute }
    })
  }
  const jobs = await deps.claim(false)
  if (!jobs.length) return counts
  let response: Awaited<ReturnType<typeof expoRequest>> | null = null
  try {
    response = await expoRequest(deps, 'send', jobs.map(job => ({ to: job.token, channelId: pushChannelId,
      title: pushLockScreenTitle, body: pushLockScreenBody, data: { kind: pushInboxKind, schema: 1, reference: job.reference } })))
  } catch { /* Expo may already have accepted the send. */ }
  const tickets = Array.isArray(response?.data) && response.data.length === jobs.length ? response.data : null
  await complete(jobs, (job, index) => {
    const retry = (backoff: number): Outcome => {
      if (backoff >= 24 * 60 * minute || job.attempts > 5) return { state: 'failed' }
      const next = now() + Math.max(minute, 2 ** (job.attempts - 1) * minute, backoff)
      return job.attempts < 5 ? { state: 'queued', next } : { state: 'failed', next, capacityRetry: true }
    }
    if (response?.status === 429) return retry(response.retry ?? 0)
    if (response && [400, 401, 403, 413].includes(response.status)) return { state: 'failed' }
    const ticket = item(tickets?.[index])
    if (ticket?.status === 'ok' && typeof ticket.id === 'string' && validTicket.test(ticket.id)) {
      return { state: 'ticketed', ticket: ticket.id, next: now() + 15 * minute }
    }
    if (ticket?.status === 'error') {
      const code = item(ticket.details)?.error
      return code === 'MessageRateExceeded' ? retry(0) : { state: 'failed', deactivate: code === 'DeviceNotRegistered' }
    }
    return { state: 'unknown' }
  })
  return counts
}
