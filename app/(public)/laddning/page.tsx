import Image from 'next/image'
import Link from 'next/link'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { formatChargingPrice, loadPublicChargingOffers } from '@/lib/charging/publicOffers'
import { chargingPwaEnabled, chargingPwaIcons, chargingPwaManifest, chargingPwaScope, chargingPwaWorker } from '@/lib/charging/publicPwa'
import PwaRegistration from './PwaRegistration'

export function generateMetadata(): Metadata {
  const icons = chargingPwaIcons.map(({ src, sizes, type }) => ({ url: src, sizes, type }))
  return {
    title: 'Gridex Laddning – ladda hemma och på vägen',
    description: 'Jämför Gridex laddabonnemang och se pris, tillgänglighet och villkor.',
    alternates: { canonical: 'https://gridex.se/laddning' },
    ...(chargingPwaEnabled() ? {
      manifest: chargingPwaManifest,
      appleWebApp: { capable: true, title: 'Gridex Laddning' },
      icons: { icon: icons, apple: icons[0] },
    } : {}),
  }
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
          {offer.binding && (
            <p className="mb-4 text-sm text-[var(--gx-text-muted)]">
              Första bindningstid {offer.binding.initial} mån. Förlängning {offer.binding.renewal} mån åt gången.{' '}
              Uppsägningstid {offer.binding.notice} kalendermån.
              {offer.id === 'flexexa' && <> Minsta fasta kostnad första perioden är {formatChargingPrice(offer.amountMinor * offer.binding.initial)} kr inklusive moms. Energitillägg kan tillkomma enligt villkoren.</>}
            </p>
          )}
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
      {chargingPwaEnabled() && <PwaRegistration script={chargingPwaWorker} scope={chargingPwaScope} />}
      <section className="grid items-center gap-8 py-12 md:grid-cols-2 md:py-20">
        <div>
          <p className="mb-4 font-medium text-[var(--gx-accent)]">Gridex Laddning</p>
          <h1 className="max-w-[13ch] text-5xl font-semibold tracking-tight sm:text-6xl">Ladda hemma och på vägen</h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-[var(--gx-text-muted)]">Ett laddabonnemang för din bil, med ersättning för verifierad hemmaladdning och publik laddning inom det avtalade nätverket.</p>
          <a className="mt-7 inline-flex min-h-12 items-center rounded-lg bg-[var(--gx-accent)] px-5 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)]" href="#abonnemang">Jämför laddabonnemangen</a>
        </div>
        <figure>
          <Image className="aspect-[3/2] w-full rounded-3xl object-cover" src="/charging/laddpunkt.webp" alt="Laddkabel ansluten till en publik laddpunkt" width={1200} height={799} sizes="(min-width: 1152px) 536px, (min-width: 768px) 47vw, 100vw" preload />
          <figcaption className="mt-2 text-sm text-[var(--gx-text-muted)]">
            Beskuret foto av Ivan Radic.{' '}
            <a className="underline underline-offset-4" href="https://commons.wikimedia.org/wiki/File:Close-up_of_an_electric_car_charging_station_with_a_car_plugged_in.jpg">Original</a>
            {' · '}
            <a className="underline underline-offset-4" href="https://creativecommons.org/licenses/by/2.0/">CC BY 2.0</a>
          </figcaption>
        </figure>
      </section>

      <section id="abonnemang" className="scroll-mt-24 py-8" aria-labelledby="charging-offers-heading">
        <h2 id="charging-offers-heading" className="mb-6 text-3xl font-semibold tracking-tight"><span id="erbjudanden" className="scroll-mt-24">Välj laddabonnemang</span></h2>
        <Suspense fallback={<p role="status">Hämtar aktuella priser och villkor …</p>}>
          <ChargingOffers />
        </Suspense>
      </section>

      <section className="py-10" aria-labelledby="charging-details-heading">
        <h2 id="charging-details-heading" className="mb-6 text-3xl font-semibold tracking-tight">Så fungerar laddningen</h2>
        <div className="grid gap-7 border-y border-white/10 py-6 md:grid-cols-3">
          <div><h3 className="mb-2 text-lg font-semibold">Hemmaladdning</h3><p className="leading-7 text-[var(--gx-text-muted)]">En kompatibel laddbox behöver kunna mäta energin för rätt bil. Ersättning för verifierad laddning visas på laddfakturan enligt abonnemangsvillkoren.</p></div>
          <div>
            <h3 className="mb-2 text-lg font-semibold">Publik laddning</h3>
            <p className="leading-7 text-[var(--gx-text-muted)]">Stationer och kontakter behöver ingå i det avtalade partnernätverket. Kontrollera täckningen och att din hemmaladdare är kompatibel före beställning.</p>
            <a className="mt-1 inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4" href="mailto:info@flexexa.com">Fråga om kompatibilitet och täckning</a>
          </div>
          <div>
            <h3 className="mb-2 text-lg font-semibold">Smartladdning</h3>
            <p className="leading-7 text-[var(--gx-text-muted)]">
              Planera när bilen behöver vara klar och hur mycket energi den behöver.{' '}
              <Link className="text-[var(--gx-accent)] underline underline-offset-4" href="/energiguide">Öppna Energiguiden</Link>.
            </p>
            <p className="mt-2 leading-7 text-[var(--gx-text-muted)]">
              Se hur laddmål och avresetid påverkar en laddplan.{' '}
              <a className="text-[var(--gx-accent)] underline underline-offset-4" href="https://flexexa.com/app">Prova ladddemon</a>.
            </p>
          </div>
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

      <section id="fragor" className="scroll-mt-24 border-t border-white/10 py-8" aria-labelledby="charging-faq-heading">
        <h2 id="charging-faq-heading" className="mb-4 text-3xl font-semibold tracking-tight">Vanliga frågor om laddabonnemanget</h2>
        <div className="divide-y divide-white/10">
          <details className="py-4">
            <summary className="cursor-pointer font-semibold">Hur säger jag upp abonnemanget?</summary>
            <p className="mt-2 leading-7 text-[var(--gx-text-muted)]">Begär uppsägning under Mina abonnemang i laddportalen. Följ villkoren för ditt avtal och kontrollera slutdatum före bekräftelse. Gridex elavtal avslutas separat.</p>
          </details>
          <details className="py-4">
            <summary className="cursor-pointer font-semibold">Kan jag ångra ett köp?</summary>
            <p className="mt-2 leading-7 text-[var(--gx-text-muted)]">Vid distansköp gäller normalt 14 dagars ångerrätt. I Beställningar hittar du ditt avtal och aktuell ångerfrist. Användning efter godkänd tidig start kan påverka ersättningen enligt avtalet och lagen.</p>
          </details>
          <details className="py-4">
            <summary className="cursor-pointer font-semibold">Hur fungerar ersättning och energitillägg?</summary>
            <p className="mt-2 leading-7 text-[var(--gx-text-muted)]">Ersättning gäller verifierad laddenergi för bilen. Beräkningen följer ditt faktiska rörliga elhandelspris och ditt avtal. Se laddvillkoren för prisreferens och beräkning av eventuellt energitillägg.</p>
          </details>
        </div>
        <a className="mt-3 inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4" href="https://ladda.flexexa.com/bestallningar">Fortsätt en befintlig beställning</a>
      </section>
    </div>
  )
}
