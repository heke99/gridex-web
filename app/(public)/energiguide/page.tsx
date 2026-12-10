import type { Metadata } from 'next'
import EnergyGuide from './EnergyGuide'

export const metadata: Metadata = {
  title: 'Energiguiden',
  description: 'Kartlägg bostad, elförbrukning, elbil, solceller och batteri.',
  alternates: { canonical: 'https://gridex.se/energiguide' },
}

export default function EnergyGuidePage() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-12 md:py-16">
      <h1 className="text-5xl font-semibold tracking-tight">Energiguiden</h1>
      <p className="mt-5 max-w-xl text-lg leading-8 text-[var(--gx-text-muted)]">Kartlägg bostadens elförbrukning och se hur elbil, solceller och batteri kan påverka ditt energiupplägg. Guiden bygger på de uppgifter du anger.</p>
      <div className="mt-8">
        <noscript><p className="mb-4">Aktivera JavaScript i webbläsaren för att använda Energiguiden.</p></noscript>
        <EnergyGuide />
      </div>
    </section>
  )
}
