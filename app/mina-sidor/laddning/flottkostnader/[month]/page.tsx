import type { Metadata } from 'next'
import { loadChargingFleetVehicleCosts } from '@/lib/charging/accountLink'
import { formatChargingFleetAmount, formatChargingFleetEnergy, isChargingFleetMonth, type ChargingFleetVehicleCosts } from '@/packages/mobile-foundation/src/chargingOverview'
import { ChargingAccountList, type ChargingListSearchParams } from '../../ChargingAccountList'

const periodsPath = '/mina-sidor/laddning/flottkostnader'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Flottkostnader per fordon – Mina sidor',
  robots: { index: false, follow: false },
}

function VehicleCostAmounts({ totals }: { totals: ChargingFleetVehicleCosts['unassigned'] }) {
  const weighted = totals.weightedPublicCostExcludingVatMinorPerKwh
  const metrics = [
    { label: 'Antal underlag', value: totals.documentCount },
    { label: 'Publik laddenergi', value: formatChargingFleetEnergy(totals.publicEnergyWh) },
    { label: 'Publik laddkostnad exkl. moms', value: formatChargingFleetAmount(totals.publicCostExcludingVatMinor) },
    { label: 'Vägd kostnad per kWh exkl. moms', value: weighted === null ? 'Ej tillämpligt' : `${formatChargingFleetAmount(weighted)}/kWh` },
  ]
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {metrics.map(({ label, value }) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-[var(--gx-text-muted)]">{label}</dt>
          <dd className="tabular-nums [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export default async function ChargingFleetVehicleCostsPage({ params, searchParams }: {
  params: Promise<{ month: string }>
  searchParams: Promise<ChargingListSearchParams>
}) {
  const { month } = await params
  const validMonth = isChargingFleetMonth(month)
  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">
        Flottkostnader per fordon{validMonth && <> <time dateTime={month}>{month}</time></>}
      </h1>
      <ChargingAccountList
        path={validMonth ? `${periodsPath}/${month}` : periodsPath}
        searchParams={await searchParams}
        load={(subject, options) => loadChargingFleetVehicleCosts(subject, { ...options, month })}
        backTo={{ path: periodsPath, label: 'Tillbaka till flottkostnader' }}
        notFoundMessage="Kostnadsperioden eller dess fordonsfördelning är inte tillgänglig."
        emptyMessage="Inga fordonskopplade kostnader i perioden."
        nextLabel="Visa fler fordon"
        renderSummary={({ unassigned }) => (
          <section aria-labelledby="unassigned-costs" className="rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-4">
            <h2 id="unassigned-costs" className="mb-3 text-lg font-semibold">Utan fordonskoppling i perioden</h2>
            <VehicleCostAmounts totals={unassigned} />
          </section>
        )}
        renderItems={items => (
          <ul aria-label="Kostnader per fordon" className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[var(--gx-surface)] px-4">
            {items.map(item => (
              <li key={item.vehicleId} className="space-y-3 py-4">
                <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">{item.plate ?? `Fordon ${item.vehicleId}`}</h2>
                <VehicleCostAmounts totals={item} />
              </li>
            ))}
          </ul>
        )}
      />
    </main>
  )
}
