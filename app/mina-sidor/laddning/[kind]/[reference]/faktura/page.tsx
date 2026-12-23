import { chargingServicePeriodLabel } from '@/packages/mobile-foundation/src/chargingInvoices'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChargingServiceError, chargingInvoiceStatusLabels, chargingLinkEnabled, loadChargingInitialInvoice } from '@/lib/charging/accountLink'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import { isChargingOverviewId } from '@/packages/mobile-foundation/src/chargingOverview'
import { customerAppTarget, customerAppWebPath } from '@/packages/mobile-foundation/src/customerAppLink'
import { formatCustomerDateTime } from '@/packages/mobile-foundation/src/customerDate'

export const dynamic = 'force-dynamic'
const kronor = new Intl.NumberFormat('sv-SE',{style:'currency',currency:'SEK'})
export const metadata: Metadata = {
  title: 'Abonnemangets första laddfaktura – Mina sidor',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function ChargingInitialInvoicePage({ params, searchParams }: {
  params: Promise<{kind: string; reference: string}>
  searchParams: Promise<{account?: string | string[]}>
}) {
  const {kind,reference} = await params
  const {account} = await searchParams
  const target = kind === 'ordrar' ? customerAppTarget('laddorder',reference) : null
  if (!target || !isChargingOverviewId(account)) notFound()

  const orderPath = customerAppWebPath(target)
  const current = `${orderPath}/faktura?${new URLSearchParams({account:account.toLowerCase()})}`
  const subject = await getPortalSession().then(({user}) =>
    user.email_confirmed_at && !user.is_anonymous ? user.id : null).catch(error => {
    if (error instanceof CustomerPortalAccessError) redirect('/login?' + new URLSearchParams({next:current}))
    return null
  })

  const result = subject && chargingLinkEnabled()
    ? await loadChargingInitialInvoice(subject,{account,order:reference}).catch(error =>
      error instanceof ChargingServiceError ? error : null)
    : null
  const invoice = result && !(result instanceof ChargingServiceError) ? result : null
  const status = result instanceof ChargingServiceError ? result.status : null
  const message = status === 404 ? 'Ingen verifierad laddfaktura finns tillgänglig för den här ordern.'
    : status === 403 ? 'Du har inte åtkomst till fakturan för det här laddkontot.'
    : status === 409 ? 'Koppla ditt laddkonto för att se fakturan.'
    : 'Laddfakturan kan inte hämtas just nu.'

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-6 py-10">
      <h1 className="text-3xl font-semibold">Abonnemangets första laddfaktura</h1>
      {invoice ? (
        <div className="space-y-4 rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <dl className="grid gap-3">
            <div><dt>Utställare</dt><dd>{invoice.issuer}</dd></div>
            <div>
              <dt>Tjänsteperiod</dt>
              <dd>
                <time dateTime={invoice.periodStartsAt}>{formatCustomerDateTime(invoice.periodStartsAt)}</time>
                {' – '}
                <time dateTime={invoice.periodEndsAt}>{formatCustomerDateTime(invoice.periodEndsAt)}</time>
              </dd>
            </div>
            <div><dt>Fakturanummer</dt><dd>{invoice.invoiceNumber}</dd></div>
            <div><dt>Status</dt><dd>{chargingInvoiceStatusLabels[invoice.status]}</dd></div>
            {invoice.vat && <>
              <div><dt>Exklusive moms</dt><dd>{kronor.format(invoice.vat.netMinor / 100)}</dd></div>
              <div><dt>Svensk moms 25 %</dt><dd>{kronor.format(invoice.vat.taxMinor / 100)}</dd></div>
              <div className="font-semibold"><dt>Totalt inklusive moms</dt><dd>{kronor.format(invoice.vat.grossMinor / 100)}</dd></div>
            </>}
          </dl>
          <p>{chargingServicePeriodLabel(invoice, false)}</p>
          <a href={invoice.pdfUrl} referrerPolicy="no-referrer"
            className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
          >Öppna laddfakturan som PDF</a>
        </div>
      ) : <p role="status">{message}</p>}
      <Link href={orderPath} prefetch={false} className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline">
        Tillbaka till laddordern
      </Link>
    </div>
  )
}
