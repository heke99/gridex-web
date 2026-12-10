import type { Metadata } from 'next'
import { loadChargingVehicles } from '@/lib/charging/accountLink'
import { ChargingAccountList, type ChargingListSearchParams } from '../ChargingAccountList'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Bilar – Mina sidor',
  robots: { index: false, follow: false },
}

export default async function ChargingVehiclesPage({ searchParams }: { searchParams: Promise<ChargingListSearchParams> }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Bilar</h1>
      <ChargingAccountList
        path="/mina-sidor/laddning/bilar"
        searchParams={await searchParams}
        load={loadChargingVehicles}
        listLabel="Bilar på laddkontot"
        emptyMessage="Inga bilar på laddkontot."
        nextLabel="Visa fler bilar"
        renderItems={vehicles => (
          <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[var(--gx-surface)] px-5">
            {vehicles.map(vehicle => (
              <li key={vehicle.id} className="flex flex-wrap gap-x-4 gap-y-1 py-3">
                <span>{vehicle.plate}</span>
                <span className="text-[var(--gx-text-muted)]">{vehicle.verified ? 'Verifierad' : 'Väntar på verifiering'}</span>
              </li>
            ))}
          </ul>
        )}
      />
    </main>
  )
}
