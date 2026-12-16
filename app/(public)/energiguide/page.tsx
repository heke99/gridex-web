import { publicMetadata } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import { qualifiedPublicChargingPortalHref } from '@/lib/charging/publicPortal.mjs'
import EnergyGuide from './EnergyGuide'

export const metadata: Metadata = publicMetadata({
  title: 'Energiguide för hem, elbil, solceller och batteri',
  description: 'Kartlägg bostad, elförbrukning, elbil, solceller och batteri.',
  alternates: { canonical: 'https://gridex.se/energiguide' },
})

export default async function EnergyGuidePage({ searchParams }: { searchParams: Promise<{ partner?: string | string[] }> }) {
  const { partner } = await searchParams
  const gridexCampaign = partner === 'gridex'

  return (
    <section className="mx-auto max-w-6xl px-6 py-12 md:py-16">
      <h1 className="break-words text-4xl font-semibold tracking-tight sm:text-5xl">Energiguiden</h1>
      <p className="mt-5 max-w-xl text-lg leading-8 text-[var(--gx-text-muted)]">Kartlägg bostadens elförbrukning och se hur elbil, solceller och batteri kan påverka ditt energiupplägg. Guiden bygger på de uppgifter du anger.</p>
      {gridexCampaign && <p className="mt-3 text-sm text-[var(--gx-text-muted)]">Länken visar vilken kampanj du kommer från. Rabatt kräver verifierad elleverans.</p>}
      <div className="mt-8">
        <noscript><p className="mb-4">Aktivera JavaScript i webbläsaren för att använda Energiguiden.</p></noscript>
        <EnergyGuide campaignOrderUrl={gridexCampaign ? qualifiedPublicChargingPortalHref('partnerChargingOffer') ?? '/laddning' : undefined} />
      </div>
    </section>
  )
}
