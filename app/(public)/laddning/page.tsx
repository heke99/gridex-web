import { publicMetadata } from '@/lib/seo/publicMetadata'
import Image from 'next/image'
import Link from 'next/link'
import type { Metadata } from 'next'
import { qualifiedPublicChargingPortalHref } from '@/lib/charging/publicPortal.mjs'
import ChargingOffers from './ChargingOffers'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = publicMetadata({
  title: 'Gridex Laddning – laddabonnemang för elbil',
  description: 'Läs hur Gridex laddabonnemang, hemmaladdning och publik laddning fungerar.',
  alternates: { canonical: 'https://gridex.se/laddning' },
})

export default function ChargingPage() {
  const signIn = qualifiedPublicChargingPortalHref('signIn')
  const orders = qualifiedPublicChargingPortalHref('orders')
  const canLink = process.env.GRIDEX_CHARGING_LINK_ENABLED === 'true'

  return (
    <div className="mx-auto max-w-6xl px-6 pb-12">
      <section className="grid items-center gap-8 py-12 md:grid-cols-2 md:py-20">
        <div>
          <p className="mb-4 font-medium text-[var(--gx-accent)]">Gridex Laddning</p>
          <h1 className="max-w-[13ch] text-5xl font-semibold tracking-tight sm:text-6xl">Ladda hemma och på vägen</h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-[var(--gx-text-muted)]">Vi förbereder ett laddabonnemang för din bil. Nya köp är stängda. Inga publika stationer eller hemmaladdare är ännu godkända för tjänsten.</p>
          <a className="mt-7 inline-flex min-h-12 items-center rounded-lg bg-[var(--gx-accent)] px-5 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)]" href={signIn ? '#abonnemang' : '#sa-fungerar-laddningen'}>{signIn ? 'Jämför laddabonnemangen' : 'Så fungerar laddningen'}</a>
          <div className="mt-1 flex flex-wrap gap-x-5">
            {canLink && <Link href="/mina-sidor/laddning" prefetch={false} className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4">Koppla mitt laddkonto</Link>}
            <Link href="/laddning/inbjudan" className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4">Jag har en laddinbjudan</Link>
          </div>
        </div>
        <Image
          className="aspect-[3/2] w-full rounded-3xl object-cover"
          src="/charging/gridex-hemmaladdning.webp"
          alt="Elbil ansluten till en laddbox vid ett hus"
          width={1296}
          height={864}
          sizes="(min-width: 1152px) 536px, (min-width: 768px) 47vw, 100vw"
          preload
        />
      </section>

      <section id="abonnemang" className="scroll-mt-28 py-8 lg:scroll-mt-24" aria-labelledby="charging-offers-heading">
        <h2 id="charging-offers-heading" className="mb-6 text-3xl font-semibold tracking-tight"><span id="erbjudanden" className="scroll-mt-28 lg:scroll-mt-24">{signIn ? 'Välj laddabonnemang' : 'Laddabonnemang'}</span></h2>
        <ChargingOffers />
      </section>

      <section id="sa-fungerar-laddningen" className="scroll-mt-28 py-10 lg:scroll-mt-24" aria-labelledby="charging-details-heading">
        <h2 id="charging-details-heading" className="mb-6 text-3xl font-semibold tracking-tight">Så fungerar laddningen</h2>
        <div className="grid gap-7 border-y border-white/10 py-6 md:grid-cols-3">
          <div><h3 className="mb-2 text-lg font-semibold">Hemmaladdning</h3><p className="leading-7 text-[var(--gx-text-muted)]">En kompatibel laddbox behöver kunna mäta energin för rätt bil. Ersättning för verifierad laddning visas på laddfakturan enligt abonnemangsvillkoren. Ersättning enligt tidigare villkor bygger på verifierat kvartspris, rörligt månadspris eller portföljpris inklusive rörliga påslag. Fastpris saknar verifierad ersättningsmodell. Negativa totalpriser behöver granskas separat.</p></div>
          <div>
            <h3 className="mb-2 text-lg font-semibold">Publik laddning</h3>
            <p className="leading-7 text-[var(--gx-text-muted)]">Stationer och kontakter behöver ingå i det avtalade partnernätverket. Kontrollera täckningen och att din hemmaladdare är kompatibel före beställning.</p>
            <div className="mt-2 flex flex-wrap gap-x-5 text-[var(--gx-accent)]">
              <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/kundservice/laddning">Öppna frågeformuläret</Link>
              <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="mailto:support@gridex.se?subject=Laddkompatibilitet">
                Fråga Gridex om kompatibilitet och täckning via e-post
              </a>
            </div>
          </div>
          <div>
            <h3 className="mb-2 text-lg font-semibold">Smartladdning</h3>
            <p className="leading-7 text-[var(--gx-text-muted)]">
              Planera när bilen behöver vara klar och hur mycket energi den behöver.{' '}
              <Link className="text-[var(--gx-accent)] underline underline-offset-4" href="/mina-sidor/laddning#laddplan">Logga in på Mina sidor för att se om du har tillgång till laddplanering</Link>.
            </p>
          </div>
        </div>
        <div className="mt-7">
          <h3 className="text-lg font-semibold">Har du redan ett laddabonnemang?</h3>
          {canLink && <p className="mt-2 text-[var(--gx-text-muted)]">
            Logga in på Mina sidor och bekräfta kopplingen med ditt laddkonto. Du behöver godkänd åtkomst till laddning.
          </p>}
          <div className="mt-1 flex flex-wrap gap-x-6 text-[var(--gx-accent)]">
            {canLink && <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/mina-sidor/laddning" prefetch={false}>Visa laddning på Mina sidor</Link>}
            {canLink && !orders && <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="https://ladda.gridex.se/bestallningar">Mina beställningar</a>}
            {signIn
              ? <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={signIn}>Logga in i laddportalen</a>
              : (
                <>
                  <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/kundservice/laddning">Öppna kundserviceformuläret</Link>
                  <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="mailto:support@gridex.se?subject=Laddabonnemang">
                    Kontakta Gridex om ditt laddabonnemang via e-post
                  </a>
                </>
              )}
          </div>
        </div>
      </section>

      <section id="fragor" className="scroll-mt-28 border-t border-white/10 py-8 lg:scroll-mt-24" aria-labelledby="charging-faq-heading">
        <h2 id="charging-faq-heading" className="mb-4 text-3xl font-semibold tracking-tight">Vanliga frågor om laddabonnemanget</h2>
        <div className="divide-y divide-white/10">
          <details className="py-4">
            <summary className="cursor-pointer font-semibold">Hur säger jag upp abonnemanget?</summary>
            <p className="mt-2 leading-7 text-[var(--gx-text-muted)]">Skriv till <a className="underline" href="mailto:support@gridex.se">support@gridex.se</a> och ange namn och registreringsnummer. Be om bekräftelse med slutdatum. Gridex elavtal avslutas separat.</p>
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
        {orders && <a className="mt-3 inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4" href={orders}>Fortsätt en befintlig beställning</a>}
      </section>
    </div>
  )
}
