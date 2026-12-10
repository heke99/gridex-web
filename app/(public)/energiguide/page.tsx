import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Energiguiden – Gridex',
  description: 'Kartlägg bostad, elförbrukning, elbil, solceller och batteri.',
  alternates: { canonical: 'https://gridex.se/energiguide' },
}

export default function EnergyGuidePage() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-16">
      <h1 className="text-5xl font-semibold tracking-tight">Energiguiden</h1>
      <p className="mt-5 max-w-xl text-lg leading-8 text-[var(--gx-text-muted)]">Kartlägg bostadens elförbrukning och se hur elbil, solceller och batteri kan påverka ditt energiupplägg. Guiden bygger på de uppgifter du anger.</p>
      <a className="mt-7 inline-flex min-h-12 items-center rounded-lg bg-[var(--gx-accent)] px-5 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)]" href="https://www.flexexa.com/energy-wizard?partner=gridex">Starta kartläggningen</a>
    </section>
  )
}
