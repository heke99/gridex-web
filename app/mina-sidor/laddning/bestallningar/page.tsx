import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChargingServiceError, chargingLinkEnabled, chargingOptions, loadChargingOrders } from '@/lib/charging/accountLink'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import { chargingOrderLabel, isChargingCursor } from '@/packages/mobile-foundation/src/chargingOverview'
import { customerAppWebPath } from '@/packages/mobile-foundation/src/customerAppLink'
import { formatCustomerDate } from '@/packages/mobile-foundation/src/customerDate'
import ChargingHistoryNavigation from '../ChargingHistoryNavigation'

const overviewPath = '/mina-sidor/laddning'
const ordersPath = `${overviewPath}/bestallningar`
const historyLink = 'inline-flex min-h-11 items-center text-[var(--gx-accent)] underline'
const historyFocusTarget = { tabIndex: -1, 'data-charging-history-focus': true }

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Laddbeställningar – Mina sidor',
  robots: { index: false, follow: false },
}

type SearchParams = Record<string, string | string[] | undefined>

function ordersHref(account: string, cursor?: string | null) {
  const query = new URLSearchParams({ account })
  if (cursor) query.set('cursor', cursor)
  return `${ordersPath}?${query}`
}

function HistoryNotice({ message, href = overviewPath, label = 'Tillbaka till Laddning' }: {
  message: string
  href?: string
  label?: string
}) {
  return (
    <div>
      <p role="status" {...historyFocusTarget}>{message}</p>
      <Link href={href} prefetch={false} className={historyLink}>{label}</Link>
    </div>
  )
}

async function OrderHistory({ searchParams }: { searchParams: SearchParams }) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(searchParams)) {
    if (value !== undefined) {
      for (const entry of Array.isArray(value) ? value : [value]) query.append(key, entry)
    }
  }
  const options = chargingOptions(query)
  const account = options?.account
  const cursor = options?.cursor ?? null
  const current = account ? ordersHref(account, cursor) : ordersPath

  const subject = await getPortalSession().then(({ user }) =>
    user.email_confirmed_at && !user.is_anonymous ? user.id : null).catch(error => {
    if (error instanceof CustomerPortalAccessError) redirect('/login?' + new URLSearchParams({ next: current }))
    return null
  })
  if (!subject) return <HistoryNotice message="Inloggningen kan inte verifieras just nu." />
  if (!chargingLinkEnabled()) return <HistoryNotice message="Öppna laddportalen för att läsa dina beställningar." />
  if (!account) {
    if (query.has('cursor')) {
      query.delete('cursor')
      const firstAccount = chargingOptions(query)?.account
      if (firstAccount) return <HistoryNotice
        message="Den här sidan med äldre beställningar kan inte öppnas."
        href={ordersHref(firstAccount)} label="Visa de senaste beställningarna"
      />
    }
    return <HistoryNotice message="Öppna beställningarna från ditt laddkonto i Laddning." />
  }

  const result = await loadChargingOrders(subject, { account, cursor }).catch(error =>
    error instanceof ChargingServiceError ? error : null)
  if (result instanceof ChargingServiceError) {
    if (result.status === 403) return <HistoryNotice message="Du har inte åtkomst till det här laddkontots beställningar." />
    if (result.status === 409) return <HistoryNotice message="Koppla ditt laddkonto för att se dina beställningar." />
    if (result.status === 400 && cursor) return <HistoryNotice
      message="Den här sidan med äldre beställningar kan inte öppnas."
      href={ordersHref(account)} label="Visa de senaste beställningarna"
    />
  }
  if (!result || result instanceof ChargingServiceError) return <HistoryNotice
    message="Beställningarna kan inte hämtas just nu."
    href={current} label="Försök igen"
  />

  const back = `${overviewPath}?${new URLSearchParams({ account: result.accountId })}`
  return (
    <section className="space-y-4" aria-label="Beställningshistorik">
      {result.orders.length ? (
        <ul
          className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[var(--gx-surface)] px-5"
          aria-label={cursor ? 'Äldre beställningar' : 'Senaste beställningarna'}
          {...historyFocusTarget}
        >
          {result.orders.map(order => {
            const date = formatCustomerDate(order.createdAt)
            const status = chargingOrderLabel(order.status)
            return (
              <li key={order.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <Link
                  href={customerAppWebPath({ section:'laddorder', reference:order.id })}
                  prefetch={false}
                  className={historyLink}
                  aria-label={`Visa beställning från ${date}${order.plate ? ` för ${order.plate}` : ''}`}
                >{date}</Link>
                {order.plate && <span>{order.plate}</span>}
                <span className="text-[var(--gx-text-muted)]">{status}</span>
              </li>
            )
          })}
        </ul>
      ) : <p {...historyFocusTarget}>{cursor ? 'Inga beställningar på den här sidan.' : 'Inga beställningar på laddkontot ännu.'}</p>}
      <nav className="flex flex-wrap gap-x-5" aria-label="Beställningshistorikens sidor">
        {result.page.hasMore && result.page.nextCursor && <Link
          href={ordersHref(result.accountId, result.page.nextCursor)} prefetch={false} className={historyLink}
        >Visa äldre beställningar</Link>}
        {cursor && <Link href={ordersHref(result.accountId)} prefetch={false} className={historyLink}>
          Visa de senaste beställningarna
        </Link>}
        <Link href={back} prefetch={false} className={historyLink}>Tillbaka till Laddning</Link>
      </nav>
    </section>
  )
}

export default async function ChargingOrdersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams
  const cursor = isChargingCursor(query.cursor) ? query.cursor : null
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Laddbeställningar</h1>
      <ChargingHistoryNavigation cursor={cursor}>
        <OrderHistory searchParams={query} />
      </ChargingHistoryNavigation>
    </main>
  )
}
