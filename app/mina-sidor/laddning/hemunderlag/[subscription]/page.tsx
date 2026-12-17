import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { chargingHomeInvoiceHref,loadChargingHomeSettlements } from '@/lib/charging/accountLink'
import { homeSurchargeBasis, formatChargingFleetAmount, formatChargingFleetEnergy, isChargingMonth, isChargingOverviewId } from '@/packages/mobile-foundation/src/chargingOverview'
import { ChargingAccountList, type ChargingListSearchParams } from '../../ChargingAccountList'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Beräknat hemunderlag – Mina sidor',
  robots: { index: false, follow: false },
}

export default async function ChargingHomeSettlementsPage({ params, searchParams }: {
  params: Promise<{ subscription: string }>
  searchParams: Promise<ChargingListSearchParams>
}) {
  const { subscription: reference } = await params
  if (!isChargingOverviewId(reference)) notFound()
  const subscription = reference.toLowerCase()
  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Beräknat hemunderlag</h1>
      <ChargingAccountList
        path={`/mina-sidor/laddning/hemunderlag/${subscription}`}
        searchParams={await searchParams}
        load={(subject, options) => loadChargingHomeSettlements(subject, { ...options, subscription })}
        validateCursor={isChargingMonth}
        emptyMessage="Inget beräknat hemunderlag kan visas för abonnemanget."
        notFoundMessage="Hemunderlaget är inte tillgängligt för abonnemanget."
        nextLabel="Visa äldre perioder"
        renderItems={(periods, result) => <ul aria-label="Stängda perioder" className="space-y-4">
          {periods.map(({ month, reimbursement, surcharge }) => <li
            key={month}
            className="space-y-3 rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5"
          >
            <h2 className="text-lg font-semibold"><time dateTime={month}>{month}</time></h2>
            <dl className="grid gap-3 [overflow-wrap:anywhere]">
              <div>
                <dt className="text-sm text-[var(--gx-text-muted)]">Beräknad hemmaersättning inkl. moms</dt>
                <dd className="tabular-nums">{formatChargingFleetAmount(reimbursement.amountIncludingVatMinor)}</dd>
              </div>
              {reimbursement.energyWh !== undefined && <div>
                <dt className="text-sm text-[var(--gx-text-muted)]">Uppmätt laddenergi i underlaget</dt>
                <dd className="tabular-nums">{formatChargingFleetEnergy(reimbursement.energyWh)}</dd>
              </div>}
              <div>
                <dt className="text-sm text-[var(--gx-text-muted)]">Energitillägg</dt>
                {surcharge.status === 'calculated' ? <dd className="tabular-nums">
                  {formatChargingFleetAmount(surcharge.amountExcludingVatMinor)} exkl. moms · {formatChargingFleetAmount(surcharge.amountIncludingVatMinor)} inkl. moms
                </dd> : <dd>{surcharge.status === 'pending' ? 'Inväntar underlag' : 'Ej tillämpligt'}</dd>}
              </div>
            </dl>
            {homeSurchargeBasis(surcharge) && <p>{homeSurchargeBasis(surcharge)}</p>}
            <Link
              href={chargingHomeInvoiceHref(result.accountId,subscription,month)}
              prefetch={false}
              aria-label={`Kontrollera laddfakturan för ${month}`}
              className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
            >Kontrollera laddfaktura</Link>
          </li>)}
        </ul>}
      />
    </div>
  )
}
