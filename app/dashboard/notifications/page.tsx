import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import CustomerInbox from '@/components/customer/CustomerInbox'
import { readInvoiceCursor } from '@/lib/customerPortal/invoicePagination'
import { CustomerPortalAccessError, getCanonicalCustomerResource, getPortalSession } from '@/lib/customerPortal/service'
import type { CustomerNotification } from '@/lib/customerPortal/types'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { robots: { index: false, follow: false } }

function inboxHref(unread: boolean, cursor?: string | null) {
  const query = new URLSearchParams()
  if (unread) query.set('view', 'unread')
  if (cursor) query.set('cursor', cursor)
  return '/dashboard/notifications' + (query.size ? `?${query}` : '')
}

export default async function DashboardNotifications({ searchParams }: { searchParams: Promise<{ cursor?: string | string[]; view?: string | string[] }> }) {
  const { view, cursor: rawCursor } = await searchParams
  if (view !== undefined && view !== 'unread') notFound()
  let cursor: string | null
  try { cursor = readInvoiceCursor(typeof rawCursor === 'string' ? [rawCursor] : rawCursor ?? []) }
  catch { notFound() }
  const unread = view === 'unread'
  const session = await getPortalSession()
  const page = await getCanonicalCustomerResource('notifications', undefined, cursor, session).catch(error => {
    if (error instanceof CustomerPortalAccessError) throw error
    return null
  })
  const rows = page ? Array.from(new Map((page.data as CustomerNotification[]).map(row => [row.id, row])).values()) : []

  return <div className="space-y-6">
    <h1 className="text-2xl font-semibold">Meddelanden</h1>
    <nav aria-label="Visa meddelanden" className="flex gap-4">
      <Link prefetch={false} href={inboxHref(false)} aria-current={!unread ? 'page' : undefined} className="text-cyan-200 underline">Alla</Link>
      <Link prefetch={false} href={inboxHref(true)} aria-current={unread ? 'page' : undefined} className="text-cyan-200 underline">Olästa</Link>
    </nav>
    {page ? <CustomerInbox key={JSON.stringify([session.user.id, unread, cursor])} notifications={rows} unread={unread}
      userId={session.user.id} hasMore={Boolean(page.page?.nextCursor)} /> : <div role="status" className="space-y-2">
      <p>Meddelandena kunde inte hämtas just nu.</p>
      <a href={inboxHref(unread, cursor)} className="text-cyan-200 underline">Försök igen</a>
    </div>}
    {(cursor || page?.page?.nextCursor) && <nav aria-label="Meddelandesidor" className="flex flex-wrap gap-4">
      {cursor && <Link prefetch={false} href={inboxHref(unread)} className="text-cyan-200 underline">Första sidan</Link>}
      {page?.page?.nextCursor && <Link prefetch={false} href={inboxHref(unread, page.page.nextCursor)} className="text-cyan-200 underline">Visa fler meddelanden</Link>}
    </nav>}
  </div>
}
