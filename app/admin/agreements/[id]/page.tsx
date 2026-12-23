import { agreementAccess } from '@/lib/admin/serviceAreas'
import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { hasLocalPdf, readAgreement } from '@/lib/admin/agreementReader'
import { button, date, fullName, method, primary, signedAt, status } from '../format'

export const dynamic = 'force-dynamic'

export default async function AgreementDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAdminPageAccess(agreementAccess)
  const { id } = await params
  const result = await readAgreement(ctx, id).catch(() => undefined)
  const back = <Link href="/admin/agreements" className={button}>Till alla elavtal</Link>
  if (!result) {
    return (
      <section className="space-y-4 rounded-3xl border border-white/10 bg-gray-950 p-6">
        <p className="text-sm text-cyan-300">Gridex El</p>
        <h1 className="text-2xl font-semibold">
          {result === null ? 'Elavtalet hittades inte' : 'Elavtalet kunde inte hämtas'}
        </h1>
        <p className="text-gray-300">
          {result === null ? 'Kontrollera avtalslänken och din behörighet.' : 'Försök hämta avtalet igen om en stund.'}
        </p>
        {back}
      </section>
    )
  }
  const { agreement: a, acceptances } = result
  const address = [a.address || a.street, a.postal_code, a.city].filter(Boolean).join(', ')
  const fields = [
    ['Kundnummer', a.customer_number], ['Avtalsreferens', a.agreement_reference], ['Produkt', a.contract_slug],
    ['Status', status(a)], ['Skapat', date(a.created_at)], ['Signeringsmetod', method(a)],
    ['Signerat', date(signedAt(a))], ['Aktiverat', date(a.activated_at)], ['Välkomstmejl skickat', date(a.welcome_email_sent_at)],
    ['E-post', a.email], ['Telefon', a.phone], ['Personnummer', a.personal_number_masked], ['Adress', address],
  ]
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      {back}
      <header className="rounded-3xl border border-white/10 bg-gray-950 p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300">Gridex El · Elavtal</p>
        <h1 className="mt-2 text-3xl font-semibold">{fullName(a)}</h1>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {a.user_id && <Link href={`/admin/customers/${a.user_id}`} className={button}>Öppna kundkort</Link>}
          {hasLocalPdf(a) ? ctx.permissions.includes('admin.access') ? (
            <a className={primary} href={`/api/agreements/${a.id}/pdf`} download>Ladda ner avtal (PDF)</a>
          ) : <p className="text-sm text-gray-300">Nedladdning kräver administratörsbehörighet.</p>
            : <p className="text-sm text-gray-300">Ingen lokal avtalsfil finns registrerad.</p>}
        </div>
      </header>
      <dl className="grid gap-5 rounded-3xl border border-white/10 bg-gray-950 p-5 sm:grid-cols-2 xl:grid-cols-3">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-gray-400">{label}</dt>
            <dd className="mt-1 text-white">{value || '—'}</dd>
          </div>
        ))}
      </dl>
      <section className="rounded-3xl border border-white/10 bg-gray-950 p-5">
        <h2 className="text-xl font-semibold">Godkända villkor</h2>
        {!acceptances ? <p role="alert" className="mt-3 text-amber-200">Godkännandena kunde inte hämtas.</p>
          : acceptances.length === 0 ? <p className="mt-3 text-gray-300">Inga godkännanden finns att visa för avtalet.</p>
          : <ul className="mt-4 divide-y divide-white/10">
              {acceptances.map(item => (
                <li key={item.id} className="py-3">
                  <p>{item.document_slug || 'Dokument'} · Version {item.document_version || '—'}</p>
                  <p className="text-sm text-gray-300">Godkänt {date(item.accepted_at)}</p>
                  {item.document_hash && <p className="mt-1 text-xs text-gray-400">Dokumentets kontrollsumma {item.document_hash}</p>}
                </li>
              ))}
            </ul>}
      </section>
    </div>
  )
}
