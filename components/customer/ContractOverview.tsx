import Link from 'next/link'
import ContractPricing from '@/components/customer/ContractPricing'
import { formatCustomerDate } from '@/lib/customerPortal/display'
import { contractStatusLabel } from '@/lib/customerPortal/statusHelper'
import type { CustomerPortalOverview } from '@/lib/customerPortal/types'

export default function ContractOverview({ overview }: { overview: CustomerPortalOverview }) {
  if (!overview.opsAvailable || overview.unavailableSections?.includes('contracts') || (!overview.authoritative && overview.contracts.length === 0)) {
    return <p role="status" className="mt-4 text-sm text-amber-100">Avtal kunde inte hämtas just nu.</p>
  }
  if (overview.contracts.length === 0) {
    return <p className="mt-4 text-sm text-white/70">Inget elavtal visas ännu. <Link href="/teckna-avtal" className="text-cyan-300 underline">Teckna ett elavtal</Link> eller <Link href="/aktivera-kundkonto" className="text-cyan-300 underline">koppla ett befintligt kundkonto</Link>.</p>
  }

  const sites = overview.unavailableSections?.includes('sites') ? [] : overview.sites
  const groups = [
    { title: 'Gällande avtal', contracts: overview.contracts.filter(contract => contract.lifecycle === 'current') },
    { title: 'Kommande avtal', contracts: overview.contracts.filter(contract => contract.lifecycle === 'upcoming') },
    { title: 'Avtal som behöver bekräftas', contracts: overview.contracts.filter(contract => contract.lifecycle === 'unconfirmed' || contract.lifecycle == null) },
  ]

  return <div className="mt-5 space-y-6">
    {groups.map(({ title, contracts }) => contracts.length > 0 && <section key={title} aria-label={title} className="space-y-3">
      <h3 className="text-sm font-semibold text-cyan-200">{title}</h3>
      {contracts.map(contract => {
        const site = contract.facility_reference ? sites.find(site => site.site_reference === contract.facility_reference) : undefined
        const direction = contract.pricing_snapshot.energy_direction
        const dates = [
          ['Önskat startdatum', contract.requested_start_date], ['Bekräftat startdatum', contract.confirmed_start_date],
          ['Faktiskt startdatum', contract.actual_start_date],
        ]
        if (!dates.some(([, value]) => value)) dates.push(['Startdatum', contract.starts_at])
        return <article key={contract.id} className="rounded-2xl border border-white/10 bg-black/30 p-5">
          <h4 className="font-medium">{contract.contract_name || contract.contract_slug || 'Elavtal'}</h4>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-white/55">Avtalsnummer</dt><dd>{contract.contract_number || contract.contract_external_ref || '—'}</dd></div>
            <div><dt className="text-white/55">Avtalsstatus</dt><dd>{contractStatusLabel(contract.status)}</dd></div>
            <div><dt className="text-white/55">Anläggning</dt><dd>{site ? [site.address, site.city].filter(Boolean).join(', ') || site.facility_id || site.site_reference : 'Behöver bekräftas'}</dd></div>
            {(direction === 'production' || direction === 'consumption') && <div><dt className="text-white/55">Energiriktning</dt><dd>{direction === 'production' ? 'Produktion' : 'Förbrukning'}</dd></div>}
            {dates.map(([label, value]) => value && <div key={label}><dt className="text-white/55">{label}</dt><dd>{formatCustomerDate(value)}</dd></div>)}
          </dl>
          <ContractPricing contract={contract} />
        </article>
      })}
    </section>)}
    {groups.every(group => group.contracts.length === 0) && <p className="text-sm text-white/70">Du kan se avslutade avtal i <Link href="/dashboard/contracts" className="text-cyan-300 underline">Mina avtal</Link>.</p>}
  </div>
}
