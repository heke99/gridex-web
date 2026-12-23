import type { AdminContext } from '@/lib/admin/getAdminContext'
import { isStrictCalendarDate, stockholmDayBounds } from '@/lib/website/businessDate'

export type Search = Partial<Record<'contract' | 'action' | 'from' | 'to' | 'limit',string | string[]>>

type AuditRow = {
  id: string
  contract_id: string
  version_id: string
  action: 'publish' | 'unpublish'
  performed_by: string
  performed_at: string
}

export function pricingFilter(search: Search) {
  const field = (name: keyof Search) => {
    const value = search[name]
    return typeof value === 'string' ? value.trim() : ''
  }
  const contract = field('contract'), action = field('action'), from = field('from'), to = field('to')
  const limit = Number(field('limit') || 50)
  if (Object.values(search).some(Array.isArray) ||
    (contract && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(contract)) ||
    (action && action !== 'publish' && action !== 'unpublish') ||
    (from && !isStrictCalendarDate(from)) || (to && !isStrictCalendarDate(to)) ||
    (from && to && from > to) || !Number.isInteger(limit) || limit < 10 || limit > 500) return null
  return {contract,action,from,to,limit}
}

export async function pricingHistory(db: AdminContext['supabase'], filter: NonNullable<ReturnType<typeof pricingFilter>>) {
  const {contract,action,from,to,limit} = filter
  let query = db.from('pricing_version_audit')
    .select('id,contract_id,version_id,action,performed_by,performed_at')
    .order('performed_at',{ascending:false}).order('id',{ascending:false}).limit(limit)
  if (contract) query = query.eq('contract_id',contract)
  if (action) query = query.eq('action',action)
  if (from) query = query.gte('performed_at',new Date(stockholmDayBounds(from).start).toISOString())
  if (to) query = query.lt('performed_at',new Date(stockholmDayBounds(to).end).toISOString())
  return query.returns<AuditRow[]>()
}
