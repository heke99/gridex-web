import { publicMetadata } from '@/lib/seo/publicMetadata'
import Link from '@/components/navigation/IntentLink'
import Breadcrumbs from '@/components/seo/Breadcrumbs'
import type { Metadata } from 'next'

export const metadata: Metadata = publicMetadata({
  title: 'Flottladdning för företag och fastigheter',
  description: 'Räkna på laddtid och effekt för företagets elbilar. Se ett exempel med sex servicebilar och förbered en förfrågan om flottladdning hos Gridex.',
  alternates: { canonical: 'https://gridex.se/foretag/flottladdning' },
})

export default function FleetChargingPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 md:py-12">
      <Breadcrumbs items={[
        { label: 'Start', href: '/' },
        { label: 'Laddning', href: '/laddning' },
        { label: 'Flottladdning', href: '/foretag/flottladdning' },
      ]} />
      <section className="mt-6 rounded-3xl border border-white/10 bg-[#0B0F17] p-5 sm:p-8 md:p-12">
        <p className="text-sm font-semibold text-cyan-300">Gridex Laddning</p>
        <h1 className="mt-4 text-balance text-3xl font-bold tracking-tight sm:text-5xl">Flottladdning för företag</h1>
        <p className="mt-4 max-w-2xl leading-7 text-gray-300">Hur mycket effekt behöver ni för att få bilarna redo till nästa arbetspass? Utgå från körsträckorna, tiden i depån och vad fastigheten kan leverera.</p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Link href="/kundservice?arende=flottladdning#kontakt" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[var(--gx-accent)] px-5 py-3 text-center font-bold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)]">Öppna formulär för flottladdning</Link>
          <a className="inline-flex min-h-12 items-center justify-center rounded-xl border border-white/40 px-4 py-3 text-center font-semibold hover:bg-white/10" href="mailto:support@gridex.se?subject=Flottladdning">Kontakta Gridex om flottladdning via e-post</a>
        </div>
      </section>

      <section className="mt-8 rounded-3xl border border-cyan-300/25 bg-cyan-400/5 p-5 sm:p-8">
        <h2 className="text-2xl font-bold">Räkneexempel för sex servicebilar</h2>
        <dl className="my-6 grid gap-3 sm:grid-cols-3">
          {[
            ['Energi per bil', '20 kWh'],
            ['Totalt för sex bilar', '120 kWh'],
            ['Snitteffekt under tio timmar', '12 kW'],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl bg-gray-950 p-4">
              <dt className="text-sm text-gray-300">{label}</dt>
              <dd className="mt-1 text-2xl font-bold text-cyan-300">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="max-w-3xl leading-7 text-gray-300">Om alla bilar står i depån från 18 till 04 behöver de tillsammans 120 kWh på tio timmar. Det blir 12 kW i snitt före laddförluster. Om två bilar ska åka redan klockan 20 behöver de tillsammans 40 kWh på två timmar, alltså minst 20 kW i snitt under de timmarna.</p>
        <p className="mt-3 max-w-3xl leading-7 text-gray-300">Kontrollera även bilarnas och laddarnas effektgränser, laddförluster och hur mycket effekt som återstår när fastighetens övriga utrustning är igång. Dygnets snitt räcker inte för att dimensionera anläggningen.</p>
        <Link href="/elavtal/foretag" className="mt-4 inline-flex min-h-11 items-center text-cyan-200 underline underline-offset-4">Jämför företagets elavtal</Link>
      </section>

      <section className="mt-12 max-w-2xl space-y-4 border-t border-white/10 pt-8" aria-labelledby="fleet-capacity-heading">
        <h2 id="fleet-capacity-heading" className="text-2xl font-semibold">Laddning för fordonsflottor och fastigheter</h2>
        <p className="leading-7 text-[var(--gx-text-muted)]">Ange antal fordon och laddplatser, typiska ankomst- och avgångstider samt vilka laddare ni har i dag. Berätta gärna om ni vill följa upp kostnad och energianvändning per fordon eller per plats.</p>
        <p className="leading-7 text-[var(--gx-text-muted)]">Elbolag och energipartner kan fråga om energiplanering och smartladdning där utrustning och avtal ger stöd. Laddoperatörer och bilhandlare kan fråga om laddnätverk och laddabonnemang för sina kunder.</p>
      </section>

      <section className="mt-8 max-w-2xl space-y-4 border-t border-white/10 pt-8" aria-labelledby="fleet-planning-heading">
        <h2 id="fleet-planning-heading" className="text-2xl font-semibold">Energiplanering för företag</h2>
        <p className="leading-7 text-[var(--gx-text-muted)]">En behörig administratör granskar åtkomsten till produkten och API:t separat. Styrning kräver verifierad bil, laddbox och styrmandat.</p>
        <Link className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4" href="/utvecklare#planering">Läs om företagsåtkomst till energiplanering</Link>
      </section>
    </div>
  )
}
