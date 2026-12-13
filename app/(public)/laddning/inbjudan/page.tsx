import Link from 'next/link'
import type { Metadata } from 'next'
import { qualifiedPublicChargingPortalHref } from '@/lib/charging/publicPortal.mjs'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Ta emot en laddinbjudan',
  alternates: { canonical: '/laddning/inbjudan' },
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default function ChargingInvitationPage() {
  const subscription = qualifiedPublicChargingPortalHref('subscriptionInvitation')
  const driver = qualifiedPublicChargingPortalHref('driverInvitation')

  return (
    <section className="mx-auto max-w-3xl px-6 py-12 sm:py-16" aria-labelledby="charging-invitation-heading">
      <h1 id="charging-invitation-heading" className="text-3xl font-semibold tracking-tight sm:text-4xl">
        Ta emot en laddinbjudan
      </h1>
      {subscription && driver ? (
        <>
          <p className="mt-4 leading-7 text-[var(--gx-text-muted)]">
            Välj vilken inbjudan du har fått. Logga in med e-postadressen som fick inbjudan.
          </p>
          <ul className="mt-8 grid gap-3 sm:grid-cols-2">
            <li>
              <a className="block h-full rounded-xl border border-[var(--gx-border)] px-4 py-4 hover:border-[var(--gx-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gx-accent)]" href={subscription}>
                <span className="font-semibold text-[var(--gx-accent)]">Ta emot ett laddabonnemang</span>
                <span className="mt-1 block text-sm leading-6 text-[var(--gx-text-muted)]">Lägg till abonnemanget för din bil.</span>
              </a>
            </li>
            <li>
              <a className="block h-full rounded-xl border border-[var(--gx-border)] px-4 py-4 hover:border-[var(--gx-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gx-accent)]" href={driver}>
                <span className="font-semibold text-[var(--gx-accent)]">Acceptera en förarinbjudan</span>
                <span className="mt-1 block text-sm leading-6 text-[var(--gx-text-muted)]">Få föraråtkomst till företagets laddabonnemang.</span>
              </a>
            </li>
          </ul>
        </>
      ) : (
        <p className="mt-4 leading-7 text-[var(--gx-text-muted)]">
          Laddportalen kan inte öppnas här just nu. Använd länken i inbjudningsmejlet.
        </p>
      )}
      <Link href="/kundservice/laddning" className="mt-5 inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4">
        Kontakta Gridex kundservice
      </Link>
    </section>
  )
}
