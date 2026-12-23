import { customerFilters, type CustomerFilter } from '@/lib/admin/customerAdmin'

export type Search = { q?: string | string[]; page?: string | string[]; filter?: string | string[] }
export function customerSearch(params: Search = {}) {
  const q = typeof params.q === 'string' ? params.q.trim().slice(0,160) : ''
  const filter = customerFilters.find(value => value === params.filter) ?? 'all'
  const page = typeof params.page === 'string' && /^\d+$/.test(params.page) ? Number(params.page) : 1
  return { q, filter, page: Number.isSafeInteger(page) && page > 0 ? page : 1 }
}

export function customerUrl(q: string, filter: CustomerFilter, page: number, userId?: string) {
  const params = new URLSearchParams()
  if (q) params.set('q',q)
  if (filter !== 'all') params.set('filter',filter)
  if (page > 1) params.set('page',String(page))
  return '/admin/customers' + (userId ? '/' + encodeURIComponent(userId) : '') + (params.size ? '?' + params : '')
}
