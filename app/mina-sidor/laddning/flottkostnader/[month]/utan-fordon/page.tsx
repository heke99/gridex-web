import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { loadChargingFleetUnassignedCosts } from '@/lib/charging/accountLink'
import { formatCustomerDateTime } from '@/packages/mobile-foundation/src/customerDate'
import { formatChargingFleetAmount,formatChargingFleetEnergy,isChargingFleetMonth } from '@/packages/mobile-foundation/src/chargingOverview'
import { ChargingAccountList,type ChargingListSearchParams } from '../../../ChargingAccountList'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Laddposter utan fordonskoppling – Mina sidor',
  robots: { index: false, follow: false },
}

export default async function ChargingFleetUnassignedPage({ params,searchParams }: {
  params: Promise<{month: string}>
  searchParams: Promise<ChargingListSearchParams>
}) {
  const {month} = await params
  if (!isChargingFleetMonth(month)) notFound()
  const periodPath = `/mina-sidor/laddning/flottkostnader/${month}`
  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Laddposter utan fordonskoppling <time dateTime={month}>{month}</time></h1>
      <ChargingAccountList
        path={periodPath+'/utan-fordon'}
        searchParams={await searchParams}
        load={(subject,options) => loadChargingFleetUnassignedCosts(subject,{...options,month})}
        backTo={{path:periodPath,label:'Tillbaka till fordonskostnader'}}
        notFoundMessage="Kostnadsperioden är inte tillgänglig."
        listLabel="Laddposter utan fordonskoppling"
        emptyMessage="Inga laddposter saknar fordonskoppling i perioden."
        nextLabel="Visa fler poster"
        renderItems={items => (
          <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[var(--gx-surface)] px-4">
            {items.map(item => {
              const startsAt = new Date(Number(item.startsAt)).toISOString()
              const endsAt = new Date(Number(item.endsAt)).toISOString()
              return <li key={item.evidenceId} className="space-y-3 py-4">
                <h2 className="text-lg font-semibold">
                  <time dateTime={startsAt}>{formatCustomerDateTime(startsAt)}</time>
                  {' – '}<time dateTime={endsAt}>{formatCustomerDateTime(endsAt)}</time>
                </h2>
                <dl className="grid gap-3 sm:grid-cols-2">
                  <div><dt className="text-[var(--gx-text-muted)]">Publik laddenergi</dt>
                    <dd className="tabular-nums">{formatChargingFleetEnergy(item.energyWh)}</dd></div>
                  <div><dt className="text-[var(--gx-text-muted)]">Publik laddkostnad exkl. moms</dt>
                    <dd className="tabular-nums">{formatChargingFleetAmount(item.publicCostExcludingVatMinor)}</dd></div>
                  <div><dt className="text-[var(--gx-text-muted)]">Underlagsreferens</dt>
                    <dd className="break-all">{item.evidenceId}</dd></div>
                  <div><dt className="text-[var(--gx-text-muted)]">Revision</dt><dd>{item.revision}</dd></div>
                </dl>
              </li>
            })}
          </ul>
        )}
      />
    </div>
  )
}
