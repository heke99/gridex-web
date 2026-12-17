import { chargingServicePeriodLabel } from '@/packages/mobile-foundation/src/chargingInvoices'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChargingServiceError, chargingInvoiceStatusLabels, chargingLinkEnabled, loadChargingHomeInvoice } from '@/lib/charging/accountLink'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import { isChargingMonth, isChargingOverviewId } from '@/packages/mobile-foundation/src/chargingOverview'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Laddfaktura – Mina sidor',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function ChargingHomeInvoicePage({ params, searchParams }: {
  params: Promise<{ subscription: string; month: string }>
  searchParams: Promise<{ account?: string | string[] }>
}) {
  const { subscription, month } = await params
  const { account } = await searchParams
  if (!isChargingOverviewId(account) || !isChargingOverviewId(subscription) || !isChargingMonth(month)) notFound()
  const query = new URLSearchParams({ account }).toString()
  const statementPath = `/mina-sidor/laddning/hemunderlag/${subscription}`
  const current = `${statementPath}/${month}/faktura?${query}`
  const subject = await getPortalSession().then(({user}) =>
    user.email_confirmed_at && !user.is_anonymous ? user.id : null).catch(error => {
    if (error instanceof CustomerPortalAccessError) redirect('/login?' + new URLSearchParams({next:current}))
    return null
  })

  const result = subject && chargingLinkEnabled()
    ? await loadChargingHomeInvoice(subject,{account,subscription,month}).catch(error =>
      error instanceof ChargingServiceError ? error : null)
    : null
  const invoice = result && !(result instanceof ChargingServiceError) ? result : null
  const status = result instanceof ChargingServiceError ? result.status : null
  const message = status === 404 ? 'Ingen verifierad laddfaktura finns tillgänglig för den här perioden.'
    : status === 403 ? 'Du har inte åtkomst till fakturan för det här laddkontot.'
    : status === 409 ? 'Koppla ditt laddkonto för att se fakturan.'
    : 'Laddfakturan kan inte hämtas just nu.'

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-6 py-10">
      <h1 className="text-3xl font-semibold">Laddfaktura</h1>
      {invoice ? (
        <div className="space-y-4 rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <dl className="grid gap-3">
            <div><dt>Utställare</dt><dd>{invoice.issuer}</dd></div>
            <div><dt>Avräkningsperiod</dt><dd><time dateTime={month}>{month}</time></dd></div>
            <div><dt>Fakturanummer</dt><dd>{invoice.invoiceNumber}</dd></div>
            <div><dt>Status</dt><dd>{chargingInvoiceStatusLabels[invoice.status]}</dd></div>
          </dl>
          <p>{chargingServicePeriodLabel(invoice)}</p>
          <a href={invoice.pdfUrl} referrerPolicy="no-referrer"
            className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
          >Öppna laddfakturan som PDF</a>
        </div>
      ) : <p role="status">{message}</p>}
      <Link href={`${statementPath}?${query}`} prefetch={false}
        className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
      >Tillbaka till hemunderlaget</Link>
    </div>
  )
}
