import { publicMetadata } from '@/lib/seo/publicMetadata'
import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = publicMetadata({
  title: 'Flottladdning för företag och fastigheter',
  description: 'Prata med Gridex Laddning om laddning och energiplanering för fordonsflottor och fastigheter.',
  alternates: { canonical: 'https://gridex.se/foretag/flottladdning' },
})

export default function FleetChargingPage() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-16">
      <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight">Flottladdning</h1>
      <p className="mt-5 max-w-xl text-lg leading-8 text-[var(--gx-text-muted)]">Planera laddning för företagets fordon utifrån var de laddas och hur de används. Kontakta oss om laddplatser, fordonsbehörigheter och uppföljning av energianvändning och kostnader.</p>
      <a className="mt-7 inline-flex min-h-12 items-center justify-center rounded-lg py-3 text-center bg-[var(--gx-accent)] px-5 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)]" href="mailto:support@gridex.se?subject=Flottladdning">Kontakta Gridex om flottladdning</a>

      <section className="mt-12 max-w-2xl space-y-4 border-t border-white/10 pt-8" aria-labelledby="fleet-capacity-heading">
        <h2 id="fleet-capacity-heading" className="text-2xl font-semibold">Laddning för fordonsflottor och fastigheter</h2>
        <p className="leading-7 text-[var(--gx-text-muted)]">Kartlägg bilar och laddare. Planera laddningen utifrån när fordonen ska användas, elpriset och hur mycket effekt som finns tillgänglig på platsen.</p>
        <p className="leading-7 text-[var(--gx-text-muted)]">Elbolag och energipartner kan fråga om energiplanering och smartladdning där utrustning och avtal ger stöd. Laddoperatörer och bilhandlare kan fråga om laddnätverk och laddabonnemang för sina kunder.</p>
      </section>

      <section className="mt-8 max-w-2xl space-y-4 border-t border-white/10 pt-8" aria-labelledby="fleet-planning-heading">
        <h2 id="fleet-planning-heading" className="text-2xl font-semibold">Energiplanering för företag</h2>
        <p className="leading-7 text-[var(--gx-text-muted)]">En behörig administratör granskar åtkomsten till produkten och API:t separat. Styrning kräver verifierad bil, laddbox och styrmandat.</p>
        <Link className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4" href="/utvecklare#planering">Läs om företagsåtkomst till energiplanering</Link>
      </section>
    </section>
  )
}
