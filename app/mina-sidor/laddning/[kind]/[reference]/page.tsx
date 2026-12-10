import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import { ChargingServiceError, chargingLinkEnabled, loadChargingDetail } from '@/lib/charging/accountLink'
import { chargingDetailLabel, chargingOrderTermsDocument, formatChargingFleetAmount } from '@/packages/mobile-foundation/src/chargingOverview'
import { customerAppTarget, customerAppWebPath, isChargingAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'
import { formatCustomerDate, formatCustomerDateTime } from '@/packages/mobile-foundation/src/customerDate'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title:'Laddning – Mina sidor', robots:{index:false,follow:false} }
const energy = new Intl.NumberFormat('sv-SE', { maximumFractionDigits:2 })
const overview = '/mina-sidor/laddning'

export default async function ChargingDetailPage({params}: {params:Promise<{kind:string;reference:string}>}) {
  const {kind, reference} = await params
  const section = kind === 'sessioner' ? 'laddsession' : kind === 'ordrar' ? 'laddorder' : ''
  const target = customerAppTarget(section, reference)
  if (!target || !isChargingAppTarget(target)) notFound()

  const subject = await getPortalSession().then(({user}) => user.email_confirmed_at && !user.is_anonymous ? user.id : null).catch(error => {
    if (error instanceof CustomerPortalAccessError) redirect('/login?' + new URLSearchParams({next:customerAppWebPath(target)}))
    return null
  })
  const detail = subject && chargingLinkEnabled() ? await loadChargingDetail(subject,target).catch(error =>
    error instanceof ChargingServiceError ? error : null) : null
  const agreement = target.section === 'laddorder' && detail && !(detail instanceof ChargingServiceError) ? detail.agreement : undefined
  const termsDocument = agreement ? chargingOrderTermsDocument(agreement.termsVersion) : null

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <Link href={overview} className="text-[var(--gx-accent)] underline">Tillbaka till Laddning</Link>
      <h1 className="my-5 text-3xl font-semibold">{target.section === 'laddsession' ? 'Laddsession' : 'Laddorder'}</h1>
      {detail instanceof ChargingServiceError ? (
        <p role="status">{detail.status === 409 ? 'Koppla ditt laddkonto för att se uppgifterna.'
          : detail.status === 403 || detail.status === 404 ? 'Uppgiften är inte tillgänglig för ditt laddkonto.'
          : 'Laddningen kan inte hämtas just nu.'}</p>
      ) : detail ? (
        <dl className="grid gap-3 rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <div><dt className="text-[var(--gx-text-muted)]">Status</dt><dd>{chargingDetailLabel(target,detail)}</dd></div>
          <div><dt className="text-[var(--gx-text-muted)]">Datum</dt><dd>{formatCustomerDate(detail.createdAt)}</dd></div>
          {detail.plate && <div><dt className="text-[var(--gx-text-muted)]">Bil</dt><dd>{detail.plate}</dd></div>}
          {detail.energyWh !== null && <div><dt className="text-[var(--gx-text-muted)]">Energi</dt><dd>{energy.format(detail.energyWh / 1000)} kWh</dd></div>}
        </dl>
      ) : (
        <p role="status">{subject ? 'Öppna laddportalen för att läsa dina uppgifter.' : 'Inloggningen kan inte verifieras just nu.'}</p>
      )}
      {agreement && (
        <section aria-labelledby="charging-agreement-title" className="mt-5 space-y-3 rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <h2 id="charging-agreement-title" className="text-xl font-semibold">Avtalsuppgifter</h2>
          <p className="font-medium [overflow-wrap:anywhere]">{agreement.name}</p>
          <dl className="grid gap-3 [overflow-wrap:anywhere]">
            <div><dt className="text-[var(--gx-text-muted)]">Ursprungligt månadspris</dt><dd>{formatChargingFleetAmount(agreement.amountMinor)}</dd></div>
            <div><dt className="text-[var(--gx-text-muted)]">Villkorsversion</dt><dd>{agreement.termsVersion}</dd></div>
            <div>
              <dt className="text-[var(--gx-text-muted)]">Accepterat av kunden</dt>
              <dd><time dateTime={agreement.acceptedAt}>{formatCustomerDateTime(agreement.acceptedAt)}</time></dd>
            </div>
            {agreement.confirmedAt && <div>
              <dt className="text-[var(--gx-text-muted)]">Bekräftat</dt>
              <dd><time dateTime={agreement.confirmedAt}>{formatCustomerDateTime(agreement.confirmedAt)}</time></dd>
            </div>}
            {termsDocument && <div>
              <dt className="text-[var(--gx-text-muted)]">Avtalspart</dt>
              <dd>{termsDocument.issuerName} ({termsDocument.registrationNumber})</dd>
            </div>}
          </dl>
          {termsDocument && <a href={termsDocument.url} className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline">
            Läs godkända villkor (PDF)
          </a>}
        </section>
      )}
    </main>
  )
}
