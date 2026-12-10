import type { ReactNode } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChargingServiceError, chargingLinkEnabled, chargingOptions } from '@/lib/charging/accountLink'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import { isChargingCursor } from '@/packages/mobile-foundation/src/chargingOverview'
import ChargingHistoryNavigation from './ChargingHistoryNavigation'

const overviewPath = '/mina-sidor/laddning'
const listLink = 'inline-flex min-h-11 items-center text-[var(--gx-accent)] underline'
const listFocusTarget = { tabIndex: -1, 'data-charging-history-focus': true }

export type ChargingListSearchParams = Record<string, string | string[] | undefined>

type ChargingListPage = { accountId: string; items: unknown[]; nextCursor: string | null }

function accountHref(path: string, account: string, cursor?: string | null) {
  const query = new URLSearchParams({ account })
  if (cursor) query.set('cursor', cursor)
  return `${path}?${query}`
}

function ListNotice({ message, href = overviewPath, label = 'Tillbaka till Laddning' }: {
  message: string
  href?: string
  label?: string
}) {
  return (
    <div>
      <p role="status" {...listFocusTarget}>{message}</p>
      <Link href={href} prefetch={false} className={listLink}>{label}</Link>
    </div>
  )
}

type ChargingAccountListProps<Result extends ChargingListPage> = {
  path: string
  searchParams: ChargingListSearchParams
  load: (subject: string, options: { account: string; cursor: string | null }) => Promise<Result>
  renderItems: (items: Result['items'], result: Result) => ReactNode
  renderSummary?: (result: Result) => ReactNode
  listLabel: string
  emptyMessage: string
  nextLabel: string
  validateCursor?: (cursor: string) => boolean
  backTo?: { path: string; label: string }
  notFoundMessage?: string
}

export function ChargingAccountList<Result extends ChargingListPage>(props: ChargingAccountListProps<Result>) {
  const requestedCursor = props.searchParams.cursor
  const cursor = isChargingCursor(requestedCursor) ? requestedCursor : null
  return (
    <ChargingHistoryNavigation cursor={cursor}>
      <ChargingAccountListContent {...props} />
    </ChargingHistoryNavigation>
  )
}

async function ChargingAccountListContent<Result extends ChargingListPage>({
  path, searchParams, load, renderItems, renderSummary, listLabel, emptyMessage, nextLabel, validateCursor,
  backTo = { path: overviewPath, label: 'Tillbaka till Laddning' }, notFoundMessage,
}: ChargingAccountListProps<Result>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(searchParams)) {
    if (value !== undefined) {
      for (const entry of Array.isArray(value) ? value : [value]) query.append(key, entry)
    }
  }
  const options = chargingOptions(query)
  const account = options?.account
  const cursor = options?.cursor ?? null
  const validCursor = cursor === null || !validateCursor || validateCursor(cursor)
  const current = account ? accountHref(path, account, validCursor ? cursor : null) : path

  const subject = await getPortalSession().then(({ user }) =>
    user.email_confirmed_at && !user.is_anonymous ? user.id : null).catch(error => {
    if (error instanceof CustomerPortalAccessError) redirect('/login?' + new URLSearchParams({ next: current }))
    return null
  })
  if (!subject) return <ListNotice message="Inloggningen kan inte verifieras just nu." />
  if (!chargingLinkEnabled()) return <ListNotice message="Öppna laddportalen för att läsa uppgifterna." />
  if (!account || !validCursor) {
    if (query.has('cursor')) {
      query.delete('cursor')
      const firstAccount = chargingOptions(query)?.account
      if (firstAccount) return <ListNotice
        message="Den här sidan kan inte öppnas."
        href={accountHref(path, firstAccount)} label="Visa första sidan"
      />
    }
    return <ListNotice message="Öppna listan från ditt laddkonto i Laddning." />
  }

  const result = await load(subject, { account, cursor }).catch(error =>
    error instanceof ChargingServiceError ? error : null)
  if (result instanceof ChargingServiceError) {
    if (result.status === 403) return <ListNotice message="Du har inte åtkomst till uppgifterna för det här laddkontot." />
    if (result.status === 409) return <ListNotice message="Koppla ditt laddkonto för att se uppgifterna." />
    if (result.status === 404 && notFoundMessage) return <ListNotice
      message={notFoundMessage} href={accountHref(backTo.path, account)} label={backTo.label}
    />
    if (result.status === 400 && cursor) return <ListNotice
      message="Den här sidan kan inte öppnas."
      href={accountHref(path, account)} label="Visa första sidan"
    />
  }
  if (!result || result instanceof ChargingServiceError) return <ListNotice
    message="Uppgifterna kan inte hämtas just nu."
    href={current} label="Försök igen"
  />

  return (
    <div className="space-y-4">
      {renderSummary?.(result)}
      {result.items.length ? (
        <section aria-label={`${listLabel}, ${cursor ? 'fler resultat' : 'första sidan'}`} {...listFocusTarget}>
          {renderItems(result.items, result)}
        </section>
      ) : <p {...listFocusTarget}>{cursor ? 'Inga uppgifter på den här sidan.' : emptyMessage}</p>}
      <nav className="flex flex-wrap gap-x-5" aria-label="Sidnavigering">
        {result.nextCursor && <Link
          href={accountHref(path, result.accountId, result.nextCursor)} prefetch={false} className={listLink}
        >{nextLabel}</Link>}
        {cursor && <Link href={accountHref(path, result.accountId)} prefetch={false} className={listLink}>
          Visa första sidan
        </Link>}
        <Link href={accountHref(backTo.path, result.accountId)} prefetch={false} className={listLink}>{backTo.label}</Link>
      </nav>
    </div>
  )
}
