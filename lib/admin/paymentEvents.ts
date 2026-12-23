import type { AdminContext } from './getAdminContext'

export const states = ['all','failed','pending','done'] as const
export type Filter = typeof states[number]
type PaymentEvent = {
  kind: string
  state: Exclude<Filter,'all'>
  at: string
  attempts: number
  reason: string | null
}
export type PaymentFeed = {
  asOf: string
  test: boolean
  pending: number
  failed: number
  done: number
  linked: number | null
  events: PaymentEvent[]
}

function count(n: unknown) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
}

export function validFeed(value: PaymentFeed | null,test: boolean,status: Filter): value is PaymentFeed {
  return !!value && value.test === test && Number.isFinite(Date.parse(value.asOf)) &&
    [value.pending,value.failed,value.done].every(count) && (test ? value.linked === null : count(value.linked)) &&
    Array.isArray(value.events) && value.events.length <= 50 && value.events.every(e =>
      e && /^[a-z_.]{1,70}$/.test(e.kind) && Number.isFinite(Date.parse(e.at)) &&
      ['failed','pending','done'].includes(e.state) && (status === 'all' || status === e.state) &&
      count(e.attempts) && (e.reason === null || /^[A-Za-z_]{1,64}$/.test(e.reason)))
}

export async function activeSuperAdmin(ctx: AdminContext) {
  if (!ctx.permissions.includes('admin.access') || !ctx.roles.includes('super_admin')) return false
  const {data,error} = await ctx.supabase.from('user_roles').select('role').eq('user_id',ctx.userId)
    .eq('role','super_admin').eq('is_active',true).limit(1)
  return !error && data?.[0]?.role === 'super_admin'
}

export async function paymentEvents(ctx: AdminContext,test: boolean,status: Filter) {
  if (!await activeSuperAdmin(ctx)) return {allowed:false} as const
  let feed: PaymentFeed | null = null
  const reader = process.env.GRIDEX_CHARGING_READER
  const key = process.env.GRIDEX_CHARGING_PUBLISHABLE_KEY
  const host = process.env.GRIDEX_CHARGING_AUTH_URL
  if (reader && key && host && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(host)) {
    try {
      const result = await fetch(host+'/rest/v1/rpc/gridex_portal_events_v1',{
        method:'POST', cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{apikey:key,'x-gridex-reader':reader,'content-type':'application/json'},
        body:JSON.stringify({test_mode:test,event_status:status}),
      })
      const data = result.ok ? await result.json() : null
      if (validFeed(data,test,status)) feed = data
    } catch { /* An unavailable feed must never be shown as an empty queue. */ }
  }
  return {allowed:true,feed} as const
}
