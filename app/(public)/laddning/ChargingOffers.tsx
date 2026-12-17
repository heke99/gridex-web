import { Suspense, type ReactNode } from 'react'
import { formatChargingPrice, gridexChargingDisplayText, loadGridexPublicChargingOffers } from '@/lib/charging/publicOffers'
import { configuredPublicChargingPortalOrigin, gridexPublicChargingPortalOrigin } from '@/lib/charging/publicPortal.mjs'
import ChargingOfferAnnouncements, { ChargingOffersUnavailable } from './ChargingOfferAnnouncements'

export default function ChargingOffers({ children }: { children?: ReactNode }) {
  return (
    <ChargingOfferAnnouncements>
      <Suspense fallback={<p role="status">Hämtar aktuella priser och villkor …</p>}>
        <ChargingOfferCatalogue />
      </Suspense>
      {children}
    </ChargingOfferAnnouncements>
  )
}

async function ChargingOfferCatalogue() {
  const catalog = await loadGridexPublicChargingOffers()
  if (!catalog || catalog.offers.some(offer => new URL(offer.termsUrl).origin !== gridexPublicChargingPortalOrigin)) {
    if (configuredPublicChargingPortalOrigin() !== gridexPublicChargingPortalOrigin) {
      return <p className="text-[var(--gx-text-muted)]">Aktuella priser och villkor visas här när Gridex laddportal öppnar.</p>
    }
    return <ChargingOffersUnavailable />
  }

  return (
    <div className="grid gap-5 md:grid-cols-2" data-catalog-version={catalog.version.replace(/^flexexa-/, 'gridex-')}>
      {catalog.offers.map((offer) => (
        <article className="flex flex-col rounded-3xl border border-white/10 bg-[var(--gx-surface)] p-6 sm:p-8" key={offer.id}>
          <h3 className="text-2xl font-semibold [overflow-wrap:anywhere]">{offer.name}</h3>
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
              {offer.id === 'flexexa'
                ? <> Minsta fasta kostnad första perioden är {formatChargingPrice(offer.amountMinor * offer.binding.initial)} kr inklusive moms.</>
                : <> Första perioden kostar {formatChargingPrice(offer.amountMinor * offer.binding.initial)} kr med obruten rabatt eller {formatChargingPrice(catalog.offers[0].amountMinor * offer.binding.initial)} kr utan rabatt, inklusive moms.</>}
              {' '}Energitillägg kan tillkomma för verifierad hemmaladdning enligt villkoren.
            </p>
          )}
          <p className="mb-4 text-sm">Nya laddavtal planeras med Gridex El AB, 559416-7149. För tidigare avtal gäller den version du godkände.</p>
          {offer.availabilityReason && <p className="mb-4 font-medium text-[var(--gx-accent)]">
            {/\b(?:flexexa\.com|trafexa)\b/i.test(offer.availabilityReason)
              ? 'Köp är tillfälligt stängt. Kontakta Gridex för mer information.'
              : gridexChargingDisplayText(offer.availabilityReason)}
          </p>}
          <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2">
            {offer.purchaseAvailable && (
              <a className="inline-flex min-h-11 items-center rounded-lg bg-[var(--gx-accent)] px-4 font-semibold text-[var(--gx-accent-ink)]" href={offer.destination}>
                Till laddportalen<span className="sr-only"> för {offer.name}</span>
              </a>
            )}
            <a className="inline-flex min-h-11 items-center [overflow-wrap:anywhere] text-[var(--gx-accent)] underline underline-offset-4" href={offer.termsUrl}>Tidigare laddvillkor ({offer.termsVersion})</a>
          </div>
        </article>
      ))}
    </div>
  )
}
