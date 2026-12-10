import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Flottladdning – Gridex',
  description: 'Prata med Gridex Laddning om laddning och uppföljning för företagets fordon.',
  alternates: { canonical: 'https://gridex.se/foretag/flottladdning' },
}

export default function FleetChargingPage() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-16">
      <h1 className="text-5xl font-semibold tracking-tight">Flottladdning</h1>
      <p className="mt-5 max-w-xl text-lg leading-8 text-[var(--gx-text-muted)]">Planera laddning för företagets fordon utifrån var de laddas och hur de används. Kontakta oss om laddplatser, fordonsbehörigheter och uppföljning av energianvändning och kostnader.</p>
      <a className="mt-7 inline-flex min-h-12 items-center rounded-lg bg-[var(--gx-accent)] px-5 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)]" href="mailto:info@flexexa.com?subject=Flottladdning">Kontakta oss om flottladdning</a>
    </section>
  )
}
