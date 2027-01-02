import { formatCustomerDate as formatDate } from '@/lib/customerPortal/display'
import { getCustomerPortalOverview } from '@/lib/customerPortal/service'
import ContractPricing from '@/components/customer/ContractPricing'
import Link from 'next/link'
import type { Metadata } from 'next'
// Import status helper to translate raw status codes
import { contractStatusLabel, statusLabel } from '@/lib/customerPortal/statusHelper'
import { isOpsError } from '@/lib/ops/errors'
import { customerAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'

// Private page: prevent search engine indexing
export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

export const dynamic = 'force-dynamic'

function priceValue(value: unknown, unit: string): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toLocaleString('sv-SE', { maximumFractionDigits: 4 })} ${unit}` : 'Inväntas'
}



export default async function DashboardContractsPage({ searchParams }: { searchParams?: Promise<{ contract?: string | string[] }> }) {
  const overview = await getCustomerPortalOverview('contracts').catch((error: unknown) => {
    if (isOpsError(error)) return null
    throw error
  })
  const unavailable = !overview?.opsAvailable || overview.unavailableSections?.includes('contracts')
  const contracts = unavailable ? [] : overview?.contracts ?? []
  const sites = overview?.unavailableSections?.includes('sites') ? [] : overview?.sites ?? []
  const events = overview?.events ?? []
  const requested = (await searchParams)?.contract
  const target = typeof requested === 'string' ? customerAppTarget('avtal', requested) : null
  const linked = target?.section === 'avtal' && overview?.verifiedCustomerAccess
    ? contracts.filter(contract => contract.contract_reference === target.reference) : []
  const displayedContracts = requested === undefined ? contracts : linked.length === 1 ? linked : []

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-2xl font-semibold">Mina avtal</h1>
        <p className="mt-2 text-sm text-white/60">
          Här ser du dina elavtal, anläggningar och aktuella statusar.
        </p>
      </div>

      {requested !== undefined && <div className="space-y-2">
        {!unavailable && linked.length !== 1 && <p role="status">Avtalet kunde inte öppnas. Kontrollera att du är inloggad på rätt kundkonto.</p>}
        <Link href="/dashboard/contracts" className="text-cyan-300 underline">Alla avtal</Link>
      </div>}
      <div className="space-y-4">
        {displayedContracts.map((contract) => {
          const site = contract.facility_reference ? sites.find(site => site.site_reference === contract.facility_reference) : undefined
          const referenceQuery = new URLSearchParams({ contract: contract.contract_reference })
          return (
          <article key={contract.id} className="rounded-3xl border border-white/10 bg-black/30 p-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <h2 className="text-lg font-semibold">
                  {contract.contract_name || contract.contract_slug || 'Elavtal'}
                </h2>
                <p className="mt-1 text-sm text-white/60">
                  Status: <span className="text-white/85">{contractStatusLabel(contract.status)}</span>
                </p>
              </div>
              <div className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] text-white/60">
                Avtalsnummer: {contract.contract_number || contract.contract_external_ref || '—'}
              </div>
            </div>

            <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {contract.requested_start_date ? <Info label="Önskat startdatum" value={formatDate(contract.requested_start_date)} /> : null}
              {contract.confirmed_start_date ? <Info label="Bekräftat startdatum" value={formatDate(contract.confirmed_start_date)} /> : null}
              {contract.actual_start_date ? <Info label="Faktiskt startdatum" value={formatDate(contract.actual_start_date)} /> : null}
              {!contract.requested_start_date && !contract.confirmed_start_date && !contract.actual_start_date
                ? <Info label="Startdatum" value={formatDate(contract.starts_at)} /> : null}
              {contract.ends_at ? <Info label="Slutdatum" value={formatDate(contract.ends_at)} /> : null}
              {typeof contract.pricing_snapshot.withdrawal_deadline_at === 'string' && contract.pricing_snapshot.withdrawal_deadline_at
                ? <Info label="Ångerfrist" value={formatDate(contract.pricing_snapshot.withdrawal_deadline_at)} /> : null}
              <Info label="Avtalsreferens" value={contract.contract_number || contract.contract_external_ref || '—'} />
              <Info label="Anläggning" value={site ? [site.address, site.city].filter(Boolean).join(', ') || site.facility_id || site.site_reference : 'Kopplingen till en anläggning saknas. Se dina anläggningar nedan.'} />
              <Info label="Skapat" value={formatDate(contract.created_at)} />
              <Info label="Energiriktning" value={contract.pricing_snapshot.energy_direction === 'production' ? 'Produktion' : contract.pricing_snapshot.energy_direction === 'consumption' ? 'Förbrukning' : 'Inväntas'} />
              <Info label="Bindningstid" value={priceValue(contract.pricing_snapshot.binding_months, 'mån')} />
              <Info label="Uppsägningstid" value={contract.pricing_snapshot.notice_days
                ? priceValue(contract.pricing_snapshot.notice_days, contract.pricing_snapshot.notice_days === 1 ? 'dag' : 'dagar')
                : priceValue(contract.pricing_snapshot.notice_months, 'mån')} />
              <Info label="Automatisk förlängning" value={contract.pricing_snapshot.auto_renew_enabled === true ? 'Ja' : contract.pricing_snapshot.auto_renew_enabled === false ? 'Nej' : 'Inväntas'} />
            </div>
            <ContractPricing contract={contract} />
            <div className="mt-4 flex flex-wrap gap-4 text-sm text-cyan-300">
              <Link prefetch={false} href={`/dashboard/contracts/prisunderlag?${referenceQuery}`} className="underline">Prisunderlag vid teckningen</Link>
              <Link prefetch={false} href={`/dashboard/documents?${referenceQuery}`} className="underline">Visa avtalsdokument</Link>
              <Link prefetch={false} href={`/dashboard/support?${referenceQuery}`} className="underline">Få hjälp med avtalet</Link>
              {site && contract.lifecycle !== 'ended' && overview?.verifiedCustomerAccess && (
                <Link prefetch={false} href={`/dashboard/support?${referenceQuery}&request=termination`} className="underline">Begär uppsägning</Link>
              )}
            </div>
          </article>
        )})}

        {(unavailable || (requested === undefined && contracts.length === 0 && !overview?.authoritative)) &&
          <p role="status" className="text-sm text-amber-100">Avtal kunde inte hämtas just nu.</p>}
        {requested === undefined && !unavailable && overview?.authoritative && contracts.length === 0 && (
          <div className="rounded-3xl border border-dashed border-white/10 bg-black/20 p-6 text-sm text-white/60">
            Du har ännu inga avtal att visa. <Link href="/teckna-avtal" className="text-cyan-300 underline">Teckna ett elavtal</Link> eller <Link href="/aktivera-kundkonto" className="text-cyan-300 underline">koppla ett befintligt kundkonto</Link>.
          </div>
        )}
      </div>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h2 className="text-lg font-semibold">Anläggningar</h2>
        <p className="mt-2 text-sm text-white/60">
          Här visas anläggningar och mätpunkter som är kopplade till dina avtal.
        </p>

        <div className="mt-4 space-y-3">
          {sites.map((site) => (
            <div key={site.id} className="rounded-2xl border border-white/10 bg-black/30 p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <div className="font-medium">
                    {[site.address, site.postal_code, site.city].filter(Boolean).join(', ') || 'Anläggning'}
                  </div>
                  <div className="mt-1 text-xs text-white/55">
                    {site.grid_owner_name || 'Nätägare kontrolleras'} • {site.price_area || site.grid_area_code || 'Område kontrolleras'}
                  </div>
                </div>
                <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] text-white/70">
                  {statusLabel(site.verification_status || site.resolution_status)}
                </span>
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <Info label="Anläggnings-ID" value={site.facility_id || 'Kontrolleras'} />
                <Info label="Mätpunkts-ID" value={site.metering_point_id || 'Kontrolleras'} />
                <Info label="Nätområde" value={site.grid_area_code || 'Kontrolleras'} />
              </div>
            </div>
          ))}

          {sites.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-4 text-sm text-white/60">
              Ingen anläggning visas ännu.
            </div>
          ) : null}
        </div>
      </section>

      {events.length > 0 ? (
        <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
          <h2 className="text-lg font-semibold">Senaste händelser</h2>
          <div className="mt-4 space-y-3">
            {events.slice(0, 8).map((event) => (
              <div key={event.id} className="rounded-2xl border border-white/10 bg-black/30 p-4 text-sm">
                <div className="text-white/85">{event.title || event.summary || statusLabel(event.event_type)}</div>
                <div className="mt-1 text-xs text-white/45">{formatDate(event.created_at)}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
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
