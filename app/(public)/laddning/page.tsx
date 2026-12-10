import Image from 'next/image'
import Link from 'next/link'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { formatChargingPrice, loadPublicChargingOffers } from '@/lib/charging/publicOffers'

export const metadata: Metadata = {
  title: 'Gridex Laddning – ladda hemma och på vägen',
  description: 'Jämför Gridex laddabonnemang och se pris, tillgänglighet och villkor.',
  alternates: { canonical: 'https://gridex.se/laddning' },
}

async function ChargingOffers() {
  const catalog = await loadPublicChargingOffers()
  if (!catalog) {
    return <p className="text-[var(--gx-text-muted)]">Aktuella priser och villkor kan inte hämtas just nu. Försök igen senare.</p>
  }

  return (
    <div className="grid gap-5 md:grid-cols-2" data-catalog-version={catalog.version}>
      {catalog.offers.map((offer) => (
        <article className="flex flex-col rounded-3xl border border-white/10 bg-[var(--gx-surface)] p-6 sm:p-8" key={offer.id}>
          <h3 className="text-2xl font-semibold">{offer.name}</h3>
          <p className="mt-4"><strong className="text-4xl font-semibold tabular-nums">{formatChargingPrice(offer.amountMinor)}</strong> kr/mån</p>
          <p className="mt-1 text-sm text-[var(--gx-text-muted)]">Inklusive moms</p>
          <p className="my-5 leading-7 text-[var(--gx-text-muted)]">
            {offer.id === 'flexexa'
              ? 'Laddabonnemang för en bil. Du behåller ditt nuvarande elavtal.'
              : 'Priset gäller under bekräftad rabattgrundande elleverans från Gridex. I övrigt gäller ordinarie laddpris. Elavtalet faktureras separat av Gridex El AB.'}
          </p>
          <p className="mb-4 text-sm">Avtalspart för laddabonnemanget är Trafexa Nordic AB.</p>
          {offer.availabilityReason && <p className="mb-4 font-medium text-[var(--gx-accent)]">{offer.availabilityReason}</p>}
          <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2">
            {offer.purchaseAvailable && <a className="inline-flex min-h-11 items-center rounded-lg bg-[var(--gx-accent)] px-4 font-semibold text-[var(--gx-accent-ink)]" href={offer.destination}>Till laddportalen</a>}
            <a className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4" href={offer.termsUrl}>Laddvillkor ({offer.termsVersion})</a>
          </div>
        </article>
      ))}
    </div>
  )
}

export default function ChargingPage() {
  return (
    <div className="mx-auto max-w-6xl px-6 pb-12">
      <section className="grid items-center gap-8 py-12 md:grid-cols-2 md:py-20">
        <div>
          <p className="mb-4 font-medium text-[var(--gx-accent)]">Gridex Laddning</p>
          <h1 className="max-w-[13ch] text-5xl font-semibold tracking-tight sm:text-6xl">Ladda hemma och på vägen</h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-[var(--gx-text-muted)]">Ett laddabonnemang för din bil, med ersättning för verifierad hemmaladdning och publik laddning inom det avtalade nätverket.</p>
          <a className="mt-7 inline-flex min-h-12 items-center rounded-lg bg-[var(--gx-accent)] px-5 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)]" href="#abonnemang">Jämför laddabonnemangen</a>
        </div>
        <Image className="aspect-[3/2] w-full rounded-3xl object-cover" src="/charging/laddpunkt.webp" alt="Laddkabel ansluten till en publik laddpunkt" width={1200} height={799} sizes="(min-width: 1152px) 536px, (min-width: 768px) 47vw, 100vw" preload />
      </section>

      <section id="abonnemang" className="scroll-mt-24 py-8" aria-labelledby="charging-offers-heading">
        <h2 id="charging-offers-heading" className="mb-6 text-3xl font-semibold tracking-tight">Välj laddabonnemang</h2>
        <Suspense fallback={<p role="status">Hämtar aktuella priser och villkor …</p>}>
          <ChargingOffers />
        </Suspense>
      </section>

      <section className="py-10" aria-labelledby="charging-details-heading">
        <h2 id="charging-details-heading" className="mb-6 text-3xl font-semibold tracking-tight">Så fungerar laddningen</h2>
        <div className="grid gap-7 border-y border-white/10 py-6 md:grid-cols-3">
          <div><h3 className="mb-2 text-lg font-semibold">Hemmaladdning</h3><p className="leading-7 text-[var(--gx-text-muted)]">En kompatibel laddbox behöver kunna mäta energin för rätt bil. Ersättning för verifierad laddning visas på laddfakturan enligt abonnemangsvillkoren.</p></div>
          <div><h3 className="mb-2 text-lg font-semibold">Publik laddning</h3><p className="leading-7 text-[var(--gx-text-muted)]">Stationer och kontakter behöver ingå i det avtalade partnernätverket. Kontrollera aktuell täckning och kompatibilitet före beställning.</p></div>
          <div><h3 className="mb-2 text-lg font-semibold">Smartladdning</h3><p className="leading-7 text-[var(--gx-text-muted)]">Planera när bilen behöver vara klar och hur mycket energi den behöver. <Link className="text-[var(--gx-accent)] underline underline-offset-4" href="/energiguide">Öppna Energiguiden</Link>.</p></div>
        </div>
        <div className="mt-7">
          <h3 className="text-lg font-semibold">Har du redan ett laddabonnemang?</h3>
          <div className="mt-1 flex flex-wrap gap-x-6 text-[var(--gx-accent)]">
            {process.env.GRIDEX_CHARGING_LINK_ENABLED === 'true' && (
              <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/mina-sidor/laddning" prefetch={false}>Visa din laddning i Mina sidor</Link>
            )}
            <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="https://ladda.flexexa.com/">Logga in i laddportalen</a>
          </div>
        </div>
      </section>
    </div>
  )
}
