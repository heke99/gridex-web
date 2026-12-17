import { qualifiedPublicChargingPortalHref } from '@/lib/charging/publicPortal.mjs'
import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import { ChargingServiceError, chargingLinkEnabled, loadChargingDetail } from '@/lib/charging/accountLink'
import { chargingDetailLabel, chargingOrderTermsDocument, chargingWithdrawalLabel, formatChargingFleetAmount } from '@/packages/mobile-foundation/src/chargingOverview'
import { customerAppTarget, customerAppWebPath, isChargingAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'
import { formatCustomerDate, formatCustomerDateTime } from '@/packages/mobile-foundation/src/customerDate'

export const dynamic = 'force-dynamic'
const energy = new Intl.NumberFormat('sv-SE', { maximumFractionDigits:2 })
const overview = '/mina-sidor/laddning'
const detailLabels = { laddsession: 'Laddsession', laddorder: 'Laddorder' }

type ChargingDetailProps = { params: Promise<{ kind: string; reference: string }> }

async function chargingTarget({ params }: ChargingDetailProps) {
  const {kind, reference} = await params
  const section = kind === 'sessioner' ? 'laddsession' : kind === 'ordrar' ? 'laddorder' : ''
  const target = customerAppTarget(section, reference)
  return target && isChargingAppTarget(target) ? target : null
}

export async function generateMetadata(props: ChargingDetailProps): Promise<Metadata> {
  const target = await chargingTarget(props)
  const title = target ? detailLabels[target.section] : 'Laddning'
  return { title: `${title} – Mina sidor`, robots: { index: false, follow: false } }
}

export default async function ChargingDetailPage(props: ChargingDetailProps) {
  const target = await chargingTarget(props)
  if (!target) notFound()

  const subject = await getPortalSession().then(({user}) => user.email_confirmed_at && !user.is_anonymous ? user.id : null).catch(error => {
    if (error instanceof CustomerPortalAccessError) redirect('/login?' + new URLSearchParams({next:customerAppWebPath(target)}))
    return null
  })
  const detail = subject && chargingLinkEnabled() ? await loadChargingDetail(subject,target).catch(error =>
    error instanceof ChargingServiceError ? error : null) : null
  const order = target.section === 'laddorder' && detail && !(detail instanceof ChargingServiceError) ? detail : null
  const agreement = order?.agreement
  const withdrawal = order?.withdrawal
  const ordersUrl = agreement?.termsVersion.startsWith('privat-') ? qualifiedPublicChargingPortalHref('orders') : undefined
  const termsDocument = agreement ? chargingOrderTermsDocument(agreement.termsVersion,agreement.termsDocument) : null

  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <Link href={overview} className="text-[var(--gx-accent)] underline">Tillbaka till Laddning</Link>
      <h1 className="my-5 text-3xl font-semibold">{detailLabels[target.section]}</h1>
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
      {order && (order.withdrawalDeadline || withdrawal) && <section className="mt-5 space-y-3">
        <h2 className="text-xl font-semibold">Ångerrätt</h2>
        {!withdrawal && <p>Ordinarie ångerfrist till och med {order.withdrawalDeadline}.</p>}
        {ordersUrl && <a className="inline-flex min-h-11 items-center underline" referrerPolicy="no-referrer"
          href={`${ordersUrl}?order=${encodeURIComponent(order.id)}`}>
          {withdrawal ? 'Öppna ärendet och spara mottagningsbevis' : 'Öppna beställningen för att ångra avtalet'}
        </a>}
        <p>{withdrawal ? 'För hjälp med ärendet eller mottagningsbeviset, kontakta ' : 'För att ångra avtalet kan du skriva till '}<a className="underline" href="mailto:support@gridex.se">support@gridex.se</a>. Ange namn och registreringsnummer.</p>
      </section>}
      {agreement?.termsVersion.startsWith('privat-') && !order?.withdrawalDeadline && !withdrawal && (
        <p className="mt-5">Ångerfristen kan inte bekräftas här. För att meddela att du ångrar avtalet, skriv till <a className="underline" href="mailto:support@gridex.se">support@gridex.se</a>. Ange namn och registreringsnummer.</p>
      )}
      {order?.initialInvoiceAvailable && <Link
        href={`${customerAppWebPath(target)}/faktura?${new URLSearchParams({account:order.accountId})}`}
        prefetch={false}
        className="mt-4 inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
      >Kontrollera abonnemangets första faktura</Link>}
      {agreement && (
        <section aria-labelledby="charging-agreement-title" className="mt-5 space-y-3 rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <h2 id="charging-agreement-title" className="text-xl font-semibold">Avtalsuppgifter</h2>
          <p className="font-medium [overflow-wrap:anywhere]">{agreement.name}</p>
          <dl className="grid gap-3 [overflow-wrap:anywhere]">
            <div><dt className="text-[var(--gx-text-muted)]">Ursprungligt månadspris</dt><dd>{formatChargingFleetAmount(agreement.amountMinor)}</dd><dd>Aktuell månadsavgift och eventuell rabatt kan inte verifieras här. Kontrollera perioden på din senaste faktura eller kontakta support@gridex.se.</dd></div>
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
            {termsDocument?.sha256 && <div>
              <dt className="text-[var(--gx-text-muted)]">Dokumentets SHA-256</dt>
              <dd>{termsDocument.sha256}</dd>
            </div>}
          </dl>
          {termsDocument?.url && <a href={termsDocument.url} className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline">
            Läs godkända villkor (PDF)
          </a>}
        </section>
      )}
      {withdrawal && (
        <section aria-labelledby="charging-withdrawal-title" className="mt-5 space-y-3 rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <h2 id="charging-withdrawal-title" className="text-xl font-semibold">Ångerärende</h2>
          <dl className="grid gap-3">
            <div><dt className="text-[var(--gx-text-muted)]">Status</dt><dd>{chargingWithdrawalLabel(withdrawal.status)}</dd></div>
            <div>
              <dt className="text-[var(--gx-text-muted)]">Mottaget</dt>
              <dd><time dateTime={withdrawal.receivedAt}>{formatCustomerDateTime(withdrawal.receivedAt)}</time></dd>
            </div>
            {withdrawal.decidedAt && <div>
              <dt className="text-[var(--gx-text-muted)]">Beslut registrerat</dt>
              <dd><time dateTime={withdrawal.decidedAt}>{formatCustomerDateTime(withdrawal.decidedAt)}</time></dd>
            </div>}
            {withdrawal.cancellationConfirmedAt && <div>
              <dt className="text-[var(--gx-text-muted)]">Avtalsavslut bekräftat</dt>
              <dd><time dateTime={withdrawal.cancellationConfirmedAt}>{formatCustomerDateTime(withdrawal.cancellationConfirmedAt)}</time></dd>
            </div>}
            {withdrawal.closedAt && <div>
              <dt className="text-[var(--gx-text-muted)]">Ärendet avslutat</dt>
              <dd><time dateTime={withdrawal.closedAt}>{formatCustomerDateTime(withdrawal.closedAt)}</time></dd>
            </div>}
            {withdrawal.noRefund && <div><dt>Beslut</dt><dd>Ingen återbetalning, 0 kr</dd></div>}
            {withdrawal.refundedAmountMinor !== undefined && <div>
              <dt className="text-[var(--gx-text-muted)]">Återbetalt belopp</dt>
              <dd>{formatChargingFleetAmount(withdrawal.refundedAmountMinor)}</dd>
            </div>}
          </dl>
        </section>
      )}
    </div>
  )
}
