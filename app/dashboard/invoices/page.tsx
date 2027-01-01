import { invoiceAdjustmentLines } from '@/packages/mobile-foundation/src/invoiceAdjustments'
import { chargingServicePeriodLabel } from '@/packages/mobile-foundation/src/chargingInvoices'
import { readInvoiceCursor } from '@/lib/customerPortal/invoicePagination'
import { notFound } from 'next/navigation'
import { customerInvoiceStatusLabel, formatCustomerCurrency as formatCurrency } from '@/lib/customerPortal/display'
import { formatCustomerDate as formatDate } from '@/lib/customerPortal/display'
import Link from 'next/link'
import { getCanonicalCustomerResource,getPortalSession } from '@/lib/customerPortal/service'
import type { CustomerInvoice } from '@/lib/customerPortal/types'
import { ChargingServiceError,chargingHomeInvoiceHref,chargingInvoiceStatusLabels,chargingLinkEnabled,isChargingInvoiceCursor,loadChargingInvoices } from '@/lib/charging/accountLink'
import { isChargingMonth,isChargingOverviewId } from '@/packages/mobile-foundation/src/chargingOverview'
import type { Metadata } from 'next'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}
function invoiceTitle(invoiceNumber: string | null, externalRef: string | null) {
  return invoiceNumber || externalRef || 'Faktura'
}

const invoicesPath = '/dashboard/invoices'
const invoiceLink = 'mt-5 inline-flex rounded-xl border border-white/10 px-4 py-2 text-sm text-white/80 transition hover:bg-white/5'
const invoiceMonth = new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'long',timeZone:'UTC'})

type ChargingInvoice = Awaited<ReturnType<typeof loadChargingInvoices>>['items'][number]
type InvoiceSearch = {cursor?: string | string[]; chargingAccount?: string | string[]; chargingCursor?: string | string[]}

function invoicePageHref(cursor: string | null, chargingAccount: string | null, chargingCursor: string | null) {
  const query = new URLSearchParams()
  if (cursor) query.set('cursor',cursor)
  if (chargingAccount) query.set('chargingAccount',chargingAccount)
  if (chargingCursor) query.set('chargingCursor',chargingCursor)
  return query.size ? invoicesPath + '?' + query : invoicesPath
}

export default async function DashboardInvoicesPage({ searchParams }: { searchParams: Promise<InvoiceSearch> }) {
  const { cursor: rawCursor,chargingAccount:rawAccount,chargingCursor:rawChargingCursor } = await searchParams
  if ((rawAccount !== undefined && !isChargingOverviewId(rawAccount)) ||
    (rawChargingCursor !== undefined && (!rawAccount || !isChargingInvoiceCursor(rawChargingCursor)))) notFound()
  const chargingAccount = rawAccount?.toLowerCase() ?? null
  const chargingCursor = rawChargingCursor ?? null
  let cursor: string | null
  try {
    cursor = readInvoiceCursor(typeof rawCursor === 'string' ? [rawCursor] : rawCursor ?? [])
  } catch {
    notFound()
  }
  const session = await getPortalSession()
  const chargingEnabled = chargingLinkEnabled() && Boolean(session.user.email_confirmed_at) && !session.user.is_anonymous
  const [resource,charging] = await Promise.all([
    getCanonicalCustomerResource('invoices',undefined,cursor,session).catch(error => {
      if (!chargingEnabled) throw error
      return null
    }),
    chargingEnabled ? loadChargingInvoices(session.user.id,{account:chargingAccount,cursor:chargingCursor}).catch(error =>
      error instanceof ChargingServiceError ? error : new ChargingServiceError(503,'charging_unavailable')) : null,
  ])
  const electricityInvoices = (resource?.data ?? []) as CustomerInvoice[]
  const chargingPage = charging instanceof ChargingServiceError ? null : charging
  const chargingError = charging instanceof ChargingServiceError ? charging.status : null
  const listedChargingAccount = chargingPage?.accountId
  const invoices = [
    ...electricityInvoices.map(invoice => {
      const month = (invoice.invoice_period_start ?? invoice.issued_at)?.slice(0,7)
      return {id:'electricity-'+invoice.id,month:isChargingMonth(month) ? month : '',card:<ElectricityInvoiceCard invoice={invoice} />}
    }),
    ...(chargingPage && listedChargingAccount ? chargingPage.items.map(invoice => ({
      id:'charging-'+invoice.subscriptionId+'-'+invoice.month,month:invoice.month,
      card:<ChargingInvoiceCard invoice={invoice} account={listedChargingAccount} />,
    })) : []),
  ]
  if (chargingPage?.items.length) invoices.sort((a,b) => b.month.localeCompare(a.month))
  const selectedChargingAccount = listedChargingAccount ?? chargingAccount

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-6">
        <h1 className="text-2xl font-semibold">Fakturor</h1>
        <p className="mt-2 text-sm text-white/60">
          {chargingEnabled ? 'Här ser du el- och laddfakturor med respektive utställare, period och dokument.'
            : 'Här ser du fakturor, belopp, förfallodatum och tillgängliga underlag.'}
        </p>
      </div>

      {invoices.length === 0 && resource && !chargingError && !chargingPage?.nextCursor ? (
        <div className="rounded-3xl border border-dashed border-white/10 bg-black/20 p-5 text-sm text-white/60 sm:p-6">
          Inga fakturor finns tillgängliga ännu.
        </div>
      ) : invoices.length ? (
        <ul className="space-y-4">
          {invoices.map(invoice => <li key={invoice.id}>{invoice.card}</li>)}
        </ul>
      ) : null}
      {!resource && <p role="status">Elfakturorna kan inte hämtas just nu.</p>}
      {chargingError === 409 ? <p role="status">
        <Link href="/mina-sidor/laddning" prefetch={false} className="text-cyan-300 underline">Koppla ditt laddkonto</Link> för att se laddfakturorna.
      </p> : chargingError === 403 || chargingError === 400 ? <p role="status">
        Laddfakturorna kan inte visas för det här kontot eller sidan.{' '}
        <Link href={invoicePageHref(cursor,null,null)} prefetch={false} className="text-cyan-300 underline">Visa mina laddfakturor</Link>
      </p> : chargingError ? <p role="status">Laddfakturorna kan inte hämtas just nu.</p> : null}
      {(cursor || resource?.page?.nextCursor || chargingCursor || chargingPage?.nextCursor) ? (
        <nav aria-label="Fakturasidor" className="flex flex-wrap gap-5">
          {cursor && <Link prefetch={false} href={invoicePageHref(null,selectedChargingAccount,chargingCursor)} className="text-cyan-300 underline">
            {chargingEnabled ? 'Första elfakturasidan' : 'Första fakturasidan'}
          </Link>}
          {resource?.page?.nextCursor && <Link prefetch={false} href={invoicePageHref(resource.page.nextCursor,selectedChargingAccount,chargingCursor)} className="text-cyan-300 underline">
            {chargingEnabled ? 'Visa fler elfakturor' : 'Visa fler fakturor'}
          </Link>}
          {chargingCursor && <Link prefetch={false} href={invoicePageHref(cursor,selectedChargingAccount,null)} className="text-cyan-300 underline">
            Första laddfakturasidan
          </Link>}
          {chargingPage?.nextCursor && <Link prefetch={false} href={invoicePageHref(cursor,chargingPage.accountId,chargingPage.nextCursor)} className="text-cyan-300 underline">
            Visa fler laddfakturor
          </Link>}
        </nav>
      ) : null}
    </div>
  )
}

function ElectricityInvoiceCard({invoice}: {invoice: CustomerInvoice}) {
  return (
    <article className="rounded-3xl border border-white/10 bg-black/30 p-5 sm:p-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 className="text-lg font-semibold">
            {invoiceTitle(invoice.invoice_number, invoice.external_invoice_ref)}
          </h2>
          <p className="mt-1 text-sm text-white/60">Elfaktura · Gridex El AB</p>
          <p className="mt-1 text-sm text-white/60">{formatDate(invoice.invoice_period_start)} – {formatDate(invoice.invoice_period_end)}</p>
        </div>
        <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] text-white/70">
          {customerInvoiceStatusLabel(invoice.status)}
        </span>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-4">
        <Info label="Belopp inklusive moms" value={formatCurrency(invoice.total_amount, invoice.currency_code)} />
        {invoiceAdjustmentLines(invoice, invoice.status, invoice.paid_at, invoice.total_amount).map(line =>
          <Info key={line.label} label={line.label} value={line.amount === null ? 'Uppgift saknas' : formatCurrency(line.amount, invoice.currency_code)} />
        )}
        <Info label="Moms" value={formatCurrency(invoice.vat_amount, invoice.currency_code)} />
        <Info label="Förfallodatum" value={formatDate(invoice.due_at)} />
        {invoice.paid_at && formatDate(invoice.paid_at) !== '—' ? <Info label="Betalningsdatum" value={formatDate(invoice.paid_at)} /> : null}
        <Info label="OCR/referens" value={invoice.ocr_number || invoice.payment_reference || '—'} />
      </div>

      <Link
        href={`/dashboard/invoices/${encodeURIComponent(invoice.invoice_reference ?? invoice.id)}`}
        prefetch={false}
        className={invoiceLink}
      >
        Visa fakturadetaljer
      </Link>
    </article>
  )
}

function ChargingInvoiceCard({invoice,account}: {invoice: ChargingInvoice; account: string}) {
  return (
    <article className="rounded-3xl border border-white/10 bg-black/30 p-5 sm:p-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 className="text-lg font-semibold">{invoice.invoiceNumber}</h2>
          <p className="mt-1 text-sm text-white/60">Laddfaktura · {invoice.issuer}</p>
          <p className="mt-1 text-sm text-white/60">
            Avräkningsperiod <time dateTime={invoice.month}>{invoiceMonth.format(new Date(invoice.month+'-01T00:00:00Z'))}</time>
          </p>
        </div>
        <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] text-white/70">
          {chargingInvoiceStatusLabels[invoice.status]}
        </span>
      </div>
      <p className="my-2 text-sm">{chargingServicePeriodLabel(invoice)}</p>
      <Link href={chargingHomeInvoiceHref(account,invoice.subscriptionId,invoice.month)} prefetch={false} className={invoiceLink}>
        Visa laddfaktura
      </Link>
    </article>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-sm">
      <div className="text-white/45">{label}</div>
      <div className="mt-2 break-words">{value}</div>
    </div>
  )
}
