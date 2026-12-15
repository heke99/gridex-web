import type { Metadata } from 'next'
import Link from 'next/link'
import { loadChargingFleetCosts } from '@/lib/charging/accountLink'
import { formatCustomerDate } from '@/packages/mobile-foundation/src/customerDate'
import { formatChargingFleetAmount, formatChargingFleetEnergy, formatChargingFleetRate, isChargingFleetMonth } from '@/packages/mobile-foundation/src/chargingOverview'
import { ChargingAccountList, type ChargingListSearchParams } from '../ChargingAccountList'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Flottkostnader – Mina sidor',
  robots: { index: false, follow: false },
}

export default async function ChargingFleetCostsPage({ searchParams }: { searchParams: Promise<ChargingListSearchParams> }) {
  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Flottkostnader</h1>
      <ChargingAccountList
        path="/mina-sidor/laddning/flottkostnader"
        searchParams={await searchParams}
        load={loadChargingFleetCosts}
        emptyMessage="Inga avslutade kostnadsperioder på laddkontot."
        nextLabel="Visa äldre perioder"
        validateCursor={isChargingFleetMonth}
        renderItems={(periods, { accountId }) => (
          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[var(--gx-surface)]">
            <table className="w-full text-left">
              <caption className="px-4 py-3 text-left">Avslutade perioder för publik laddning</caption>
              <thead className="text-[var(--gx-text-muted)]">
                <tr>
                  <th scope="col" className="px-4 py-3">Månad</th>
                  <th scope="col" className="px-4 py-3">Stängningsdatum</th>
                  <th scope="col" className="px-4 py-3 text-right">Antal underlag</th>
                  <th scope="col" className="px-4 py-3 text-right">Publik laddenergi</th>
                  <th scope="col" className="px-4 py-3 text-right">Publik laddkostnad exkl. moms</th>
                  <th scope="col" className="px-4 py-3 text-right">Vägt snittpris exkl. moms</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 border-t border-white/10">
                {periods.map(period => (
                  <tr key={period.month}>
                    <th scope="row" className="whitespace-nowrap px-4 py-3 font-medium">
                      {period.vehicleTotalsAvailable ? (
                        <Link
                          href={`/mina-sidor/laddning/flottkostnader/${period.month}?${new URLSearchParams({ account: accountId })}`}
                          prefetch={false}
                          aria-label={`Visa fordonskostnader för ${period.month}`}
                          className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
                        ><time dateTime={period.month}>{period.month}</time></Link>
                      ) : <time dateTime={period.month}>{period.month}</time>}
                    </th>
                    <td className="whitespace-nowrap px-4 py-3">{formatCustomerDate(period.closedAt)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{period.documentCount}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                      {formatChargingFleetEnergy(period.publicEnergyWh)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                      {formatChargingFleetAmount(period.publicCostExcludingVatMinor)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                      {formatChargingFleetRate(period)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      />
    </div>
  )
}
