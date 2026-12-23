import Link from 'next/link'
import { agreementAccess, customerAccess } from '@/lib/admin/serviceAreas'
import { canAccessByRule } from '@/lib/admin/guards'
import { requireOperationsPage } from '@/lib/admin/operationsPage'
import { contractStatusLabel } from '@/packages/mobile-foundation/src/customerDetails'
import { readAgreementHistory } from './history'

export const dynamic = 'force-dynamic'

const documents = new Map([
  ['agreement','Avtal'],['terms','Avtalsvillkor'],['agreement_terms','Avtalsvillkor'],
  ['privacy','Integritetspolicy'],['privacy_policy','Integritetspolicy'],
  ['cookies','Kakor'],['cookie_policy','Kakor'],
])
const statuses = new Map([
  ['email_sent','Mejl skickat'],['email_signed','Signerat via e-post'],
  ['bankid_started','BankID påbörjat'],['bankid_signed','Signerat med BankID'],['finalized','Färdigställt'],
])
const button = 'inline-flex min-h-11 items-center rounded-xl border border-white/15 px-3 text-sm text-cyan-200 hover:border-cyan-300'

export default async function AgreementsAuditPage() {
  const ctx = await requireOperationsPage('audit')
  const customerLink = canAccessByRule(ctx,customerAccess)
  const agreementLink = canAccessByRule(ctx,agreementAccess)
  const history = await readAgreementHistory(ctx).catch(() => null)

  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-white/10 bg-white/5 p-4 sm:p-6">
        <div>
          <h1 className="text-2xl font-semibold">Avtalshistorik</h1>
          <p className="mt-2 text-sm text-white/70">De 200 senaste godkännandena. Tider visas i svensk tid.</p>
        </div>
        <form action="/admin/audit/agreements" method="get">
          <button type="submit" className={button}>Uppdatera</button>
        </form>
      </header>

      {!history ? <p role="alert" className="rounded-2xl border border-amber-300/30 p-4 text-amber-200">
        Godkännandena kunde inte hämtas. Uppdatera sidan för att försöka igen.
      </p> : <>
        {history.partial && <p role="alert" className="rounded-2xl border border-amber-300/30 p-4 text-amber-200">
          Vissa avtalsuppgifter kunde inte hämtas. Du kan fortfarande se godkännandena.
        </p>}
        {!history.rows.length && <p role="status" className="p-4 text-white/75">Inga godkännanden hittades.</p>}
        <ol className="divide-y divide-white/10">
          {history.rows.map(({row,agreement}) => {
            const name = [agreement?.first_name,agreement?.last_name].filter(Boolean).join(' ').trim()
            const method = agreement?.sign_method
            const status = agreement?.status
            return <li key={row.id} className="grid gap-3 py-4 lg:grid-cols-2">
              <div>
                <h2 className="font-medium">{documents.get(row.document_slug ?? '') || row.document_slug || 'Godkännande'}</h2>
                {row.document_version && <p className="text-sm text-white/75">Version {row.document_version}</p>}
                {row.accepted_at && <time className="text-sm text-white/75" dateTime={row.accepted_at}>
                  {new Date(row.accepted_at).toLocaleString('sv-SE',{timeZone:'Europe/Stockholm'})}
                </time>}
              </div>
              {agreement ? <div>
                <p className="font-medium">{name || 'Namn saknas'}</p>
                <p className="text-sm text-white/75">{statuses.get(status ?? '') || contractStatusLabel(status)}
                  {method && <> · {method === 'bankid' ? 'BankID' : method === 'email' ? 'E-post' : method}</>}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {agreementLink && <Link prefetch={false} href={`/admin/agreements/${agreement.id}`} className={button}>Öppna avtal</Link>}
                  {customerLink && agreement.user_id && <Link prefetch={false}
                    href={`/admin/customers/${encodeURIComponent(agreement.user_id)}`} className={button}>Öppna kund</Link>}
                </div>
              </div> : <p className="text-sm text-white/70">{row.agreement_id ? 'Avtalet är inte tillgängligt.' : 'Inget kopplat avtal.'}</p>}
            </li>
          })}
        </ol>
      </>}
    </div>
  )
}
