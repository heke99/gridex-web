import type { Metadata } from 'next'
import { Suspense } from 'react'
import { publicChargingPortalHref } from '@/lib/charging/publicPortal.mjs'
import ChargingOffers from '../../laddning/ChargingOffers'

export const metadata: Metadata = {
  title: 'Ladderbjudanden – Gridex',
  robots: { index: false, follow: true },
  alternates: { canonical: 'https://gridex.se/laddning' },
}

export default function ChargingPartnerPage() {
  return (
    <div className="mx-auto max-w-6xl px-6 pb-12 pt-12 md:pt-20">
      <h1 className="text-5xl font-semibold tracking-tight sm:text-6xl">Gridex Laddning</h1>
      <p className="mt-5 max-w-xl text-lg leading-8 text-[var(--gx-text-muted)]">Behåll ditt elavtal eller kombinera laddabonnemanget med ett elavtal från Gridex.</p>

      <section className="mt-10" aria-labelledby="partner-offers-heading">
        <h2 id="partner-offers-heading" className="mb-6 text-3xl font-semibold tracking-tight">Välj laddabonnemang</h2>
        <Suspense fallback={<p role="status">Hämtar aktuella priser och villkor …</p>}>
          <ChargingOffers>
            <div className="mt-7 flex flex-wrap gap-x-6 text-[var(--gx-accent)]">
              <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="/energiguide?partner=gridex" referrerPolicy="no-referrer">Kartlägg ditt hem</a>
              <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={publicChargingPortalHref('partnerOrders')} referrerPolicy="no-referrer">Fortsätt en befintlig beställning</a>
            </div>
          </ChargingOffers>
        </Suspense>
      </section>
    </div>
  )
}
