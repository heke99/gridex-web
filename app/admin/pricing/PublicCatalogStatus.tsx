import { stockholmCalendarDate } from '@/lib/website/businessDate'
import type { WebsiteCustomerType } from '@/lib/website/customerType'
import { WEBSITE_PRICE_AREAS } from '@/lib/website/publicApi'
import { selectAutomaticPublicContractPriceOption } from '@/lib/website/publicContractContract'
import { loadWebsitePublicContractFeed } from '@/lib/website/publicContractFeed'
import { verifiedPriceOptionTerms } from '@/lib/website/priceOptionTerms'

const verifiedTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'medium',
})

async function CatalogForCustomer({ type, label, date }: { type: WebsiteCustomerType; label: string; date: string }) {
  const feed = await loadWebsitePublicContractFeed({ context: 'admin_public_catalog', customerType: type }).catch(() => null)
  const status = !feed ? 'Katalogen är tillfälligt otillgänglig' : feed.snapshot.stale
    ? 'Sparad katalog. Ny digital teckning är pausad.'
    : `${feed.cards.length} ${feed.cards.length === 1 ? 'synligt erbjudande' : 'synliga erbjudanden'}`

  return <div className="min-w-0 space-y-2">
    <h3 className="font-medium text-gray-100">{label}</h3>
    <p className="text-sm text-gray-300">{status}</p>
    {feed && <>
      <p className="text-sm text-gray-300">
        OPS-revision {feed.snapshot.publication_revision ?? 'saknas'} · Senast verifierad <time dateTime={feed.snapshot.fetched_at}>
          {verifiedTime.format(new Date(feed.snapshot.fetched_at))}
        </time>
      </p>
      {!feed.snapshot.stale && <dl className="grid grid-cols-4 gap-2 text-sm">
        {WEBSITE_PRICE_AREAS.map((area) => {
          const count = feed.cards.filter(({ contract, display }) => {
            if (!display.onlineReady || (contract.price_areas?.length && !contract.price_areas.includes(area))) return false
            const selection = selectAutomaticPublicContractPriceOption({
              customer_type: type, price_area_code: area, start_date: date, options: contract.price_options,
            })
            return selection.status === 'selected' && verifiedPriceOptionTerms(contract, selection.option) !== null
          }).length
          return <div key={area} className="rounded-lg border border-gray-800 p-2">
            <dt className="text-gray-400">{area}</dt>
            <dd className="font-medium text-gray-100">{count}</dd>
          </div>
        })}
      </dl>}
    </>}
  </div>
}

export default function PublicCatalogStatus() {
  const date = stockholmCalendarDate()
  return <section className="space-y-3 rounded-xl border border-gray-800 bg-gray-950 p-5">
    <h2 className="font-semibold text-gray-100">Webbens publika avtalskatalog</h2>
    <p className="text-sm text-gray-400">Antal erbjudanden med giltigt standardpris per elområde för startdatum {date}.</p>
    <div className="grid gap-5 lg:grid-cols-2">
      <CatalogForCustomer type="private" label="Privatkunder" date={date} />
      <CatalogForCustomer type="business" label="Företag" date={date} />
    </div>
  </section>
}
