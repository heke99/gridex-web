import { agreementAccess, agreementExportAccess } from '@/lib/admin/serviceAreas'
import Link from 'next/link'
import { AGREEMENT_EXPORT_LIMIT } from '@/lib/admin/agreementExport'
import { hasLocalPdf, listAgreements, PAGE_SIZE } from '@/lib/admin/agreementReader'
import { canAccessByRule, requireAdminPageAccess } from '@/lib/admin/guards'
import { button, date, fullName, method, primary, signedAt, status } from './format'

export const dynamic = 'force-dynamic'

type Query = { q?: string | string[]; page?: string | string[] }

export default async function AgreementsPage({ searchParams }: { searchParams?: Promise<Query> }) {
  const ctx = await requireAdminPageAccess(agreementAccess)
  const params = await searchParams
  const q = typeof params?.q === 'string' ? params.q.trim().slice(0, 100) : ''
  const page = typeof params?.page === 'string' && /^[1-9]\d{0,7}$/.test(params.page) ? Number(params.page) : 1
  const canExport = canAccessByRule(ctx, agreementExportAccess)
  const canViewProducts = canAccessByRule(ctx, { anyOf: ['contracts.read', 'contracts.write'] })
  const pageLink = (n: number) => '/admin/agreements?' + new URLSearchParams({ ...(q ? { q } : {}), page: String(n) })
  const result = await listAgreements(ctx, q, page).catch(() => null)
  const start = (page - 1) * PAGE_SIZE

  return (
    <div className="space-y-5">
      <header className="rounded-3xl border border-white/10 bg-gray-950 p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300">Gridex El</p>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-semibold">Elavtal</h1>
          {canViewProducts && <Link href="/admin/contracts" className={button}>Elprodukter</Link>}
        </div>
        <p className="mt-3 text-sm leading-6 text-gray-300">
          Här visas avtal i Gridex webbregister. Nya avtal och avtalsmejl hanteras i OPS.
        </p>
      </header>

      <form action="/admin/agreements" method="get" role="search" className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 grow basis-72 text-sm text-gray-200">
          Sök på namn, e-post, kundnummer, produkt eller avtalsreferens
          <input type="search" name="q" maxLength={100} defaultValue={q} autoComplete="off"
            className="mt-2 block h-11 w-full rounded-xl border border-white/20 bg-gray-950 px-4 text-base text-white focus-visible:outline-cyan-300" />
        </label>
        <button type="submit" className={primary}>Sök</button>
        {(q || page > 1) && <Link href="/admin/agreements" className={button}>Rensa</Link>}
      </form>

      {!result ? (
        <section role="alert" className="space-y-4 rounded-2xl border border-amber-400/40 p-5">
          <h2 className="font-semibold">Elavtalen kunde inte hämtas</h2>
          <a href={pageLink(page)} className={button}>Försök igen</a>
        </section>
      ) : (
        <section className="rounded-3xl border border-white/10 bg-gray-950">
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
            <h2 className="text-lg font-semibold">
              {q ? 'Sökresultat' : 'Alla elavtal'} ({result.total.toLocaleString('sv-SE')})
            </h2>
            {canExport && (
              <div>
                <a href="/api/admin/agreements/export" download className={button}>Exportera elavtal (CSV)</a>
                <p className="mt-1 text-xs text-gray-400">
                  De {AGREEMENT_EXPORT_LIMIT.toLocaleString('sv-SE')} senaste avtalen, oavsett sökning.
                </p>
              </div>
            )}
          </div>
          {result.rows.length === 0 && (
            <div className="space-y-3 border-t border-white/10 p-5 text-gray-300">
              {result.total > 0 ? (
                <><p>Det finns inga avtal på den här sidan.</p><Link className={button} href={pageLink(1)}>Första sidan</Link></>
              ) : q ? (
                <><p>Inga elavtal matchade sökningen.</p><Link className={button} href="/admin/agreements">Visa alla elavtal</Link></>
              ) : <p>Det finns inga elavtal att visa i webbregistret. Kontrollera OPS om du saknar ett nytt avtal.</p>}
            </div>
          )}
          <ul className="divide-y divide-white/10 border-t border-white/10">
            {result.rows.map(a => (
              <li key={a.id} className="grid gap-4 p-5 [overflow-wrap:anywhere] sm:grid-cols-2">
                <div>
                  <h3 className="font-semibold">{fullName(a)}</h3>
                  <p className="mt-1 text-sm text-gray-300">{a.email || 'E-post saknas'}</p>
                  <p className="mt-1 text-sm text-gray-400">Kundnummer {a.customer_number || '—'}</p>
                  <p className="mt-1 text-sm text-gray-400">Referens {a.agreement_reference || '—'}</p>
                  <p className="mt-1 text-sm text-gray-400">Produkt {a.contract_slug || '—'}</p>
                </div>
                <div className="text-sm leading-6 text-gray-300">
                  <p className="font-medium text-cyan-200">{status(a)}{a.activated_at && ' · Aktiverat'}</p>
                  <p>Skapat {date(a.created_at)}</p>
                  <p>{signedAt(a) ? `Signerat ${date(signedAt(a))} · ${method(a)}` : 'Signeringsdatum saknas'}</p>
                  <p>{hasLocalPdf(a) ? 'PDF registrerad' : 'Lokal PDF saknas'} · {a.welcome_email_sent_at ? 'Välkomstmejl skickat' : 'Välkomstmejl saknas'}</p>
                </div>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <Link prefetch={false} href={`/admin/agreements/${a.id}`} className={button}>Öppna avtal</Link>
                  {a.user_id && <Link prefetch={false} href={`/admin/customers/${a.user_id}`} className={button}>Kundkort</Link>}
                </div>
              </li>
            ))}
          </ul>
          {result.rows.length > 0 && result.total > PAGE_SIZE && (
            <nav aria-label="Avtalssidor" className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 p-5">
              <span className="text-sm text-gray-300">Visar {start + 1}–{start + result.rows.length} av {result.total}</span>
              <div className="flex flex-wrap gap-2">
                {page > 1 && <Link href={pageLink(page - 1)} className={button}>Föregående</Link>}
                {start + result.rows.length < result.total && <Link href={pageLink(page + 1)} className={button}>Nästa</Link>}
              </div>
            </nav>
          )}
        </section>
      )}
    </div>
  )
}
