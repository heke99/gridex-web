import { customerAccess, agreementAccess } from '@/lib/admin/serviceAreas'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { canAccessByRule, requireAdminPageAccess } from '@/lib/admin/guards'
import { getCustomerAdminDetail } from '@/lib/admin/customerAdmin'
import { canManageCustomers } from '@/lib/admin/accountAccess'
import { CustomerAccountControls } from '@/app/admin/users/CustomerAccountForm'
import { contractStatusLabel } from '@/packages/mobile-foundation/src/customerDetails'
import { customerSearch, customerUrl, type Search } from '../navigation'

export const dynamic = 'force-dynamic'

function acceptanceTypeLabel(item: {
  type?: string | null
  acceptance_type?: string | null
  kind?: string | null
  category?: string | null
}) {
  return (
    item.type ??
    item.acceptance_type ??
    item.kind ??
    item.category ??
    'acceptance'
  )
}

export default async function AdminCustomerDetailPage({
  params, searchParams,
}: {
  searchParams?: Promise<Search>
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const viewer = await requireAdminPageAccess(customerAccess)

  const manage = viewer.permissions.includes('admin.access') && canManageCustomers(viewer)
  const {q,filter,page} = customerSearch(await searchParams)
  const detail = await getCustomerAdminDetail(id)

  if (!detail.card) {
    notFound()
  }

  const customer = detail.card

  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <div className="rounded-3xl border border-gray-800 bg-gray-950 p-4 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="text-xs uppercase tracking-[0.2em] text-gray-400">
              Kundkort
            </div>
            <h1 className="mt-2 text-3xl font-bold text-white">
              {customer.fullName}
            </h1>
            <p className="mt-3 text-gray-400">
              {customer.email ?? 'E-post saknas'} · {customer.customerNumber ? 'Kundnummer ' + customer.customerNumber : 'Kundnummer saknas'}
            </p>
          </div>

          <Link
            href={customerUrl(q,filter,page)} prefetch={false}
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/5 px-4 text-sm font-medium hover:bg-white/10"
          >
            Tillbaka till kunder
          </Link>
        </div>
      </div>

      {manage && <CustomerAccountControls userId={customer.userId} />}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Totala avtal" value={customer.agreementsCount} />
        <Kpi label="Aktiva avtal" value={customer.activeAgreementsCount} />
        <Kpi label="Dokument" value={customer.documentsCount} />
        <Kpi label="Signerade avtal" value={customer.signedAgreementsCount} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-3xl border border-gray-800 bg-gray-950 p-4 sm:p-6">
          <h2 className="text-xl font-semibold text-white">Kundinformation</h2>
          <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Info label="Kundnummer" value={customer.customerNumber ?? '—'} />
            <Info label="Kontostatus" value={customer.userStatus === 'inactive' ? 'Inaktivt' : customer.userStatus === 'active' ? 'Aktivt' : '—'} />
            {customer.companyName && <Info label="Företag" value={customer.companyName} />}
            <Info label="E-post" value={customer.email ?? '—'} />
            <Info label="Telefon" value={customer.phone ?? '—'} />
            <Info label="Personnummer" value={customer.personalNumber ?? '—'} />
            <Info label="Registrering" value={registrationLabel(customer.onboardingState)} />
            <Info label="Skapad" value={customer.createdAt ? formatDate(customer.createdAt) : '—'} />
            <Info label="Konto-id" value={customer.userId} />
          </div>
        </section>

        <section className="rounded-3xl border border-gray-800 bg-gray-950 p-4 sm:p-6">
          <h2 className="text-xl font-semibold text-white">Senaste godkännanden</h2>
          <div className="mt-5 space-y-3">
            <Info label="Villkor" value={customer.latestAcceptedTermsAt ? formatDate(customer.latestAcceptedTermsAt) : '—'} />
            <Info label="Integritet" value={customer.latestAcceptedPrivacyAt ? formatDate(customer.latestAcceptedPrivacyAt) : '—'} />
            <Info label="Cookies" value={customer.latestAcceptedCookiesAt ? formatDate(customer.latestAcceptedCookiesAt) : '—'} />
            <Info label="Senaste signering" value={customer.latestSignedAt ? formatDate(customer.latestSignedAt) : '—'} />
            <Info label="Senaste aktivering" value={customer.latestActivatedAt ? formatDate(customer.latestActivatedAt) : '—'} />
          </div>
        </section>
      </div>

      <section className="rounded-3xl border border-gray-800 bg-gray-950 p-4 sm:p-6">
        <h2 className="text-xl font-semibold text-white">Avtal</h2>
        <div className="mt-5 space-y-4">
          {detail.agreements.map((agreement) => (
            <div key={(agreement.portalOnly ? 'portal-' : 'local-') + agreement.id} className="rounded-2xl border border-white/10 bg-black/20 p-3 sm:p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <div className="text-lg font-semibold text-white">
                    {agreement.contract_slug ?? 'Elavtal'}
                  </div>
                  <div className="mt-1 text-sm text-gray-400">
                    Avtalsreferens • {agreement.agreement_reference || agreement.id}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Badge label={agreement.status === 'finalized' ? 'Färdigställt' : contractStatusLabel(agreement.status)} />
                  {agreement.sign_method && <Badge label={agreement.sign_method} />}
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
                <Info label="Skapat" value={formatDate(agreement.created_at)} />
                {agreement.portalOnly ? <Info label="Signerat" value={agreement.signed_at ? formatDate(agreement.signed_at) : '—'} /> : <>
                <Info label="E-postsignerat" value={agreement.email_signed_at ? formatDate(agreement.email_signed_at) : '—'} />
                <Info label="BankID-signerat" value={agreement.bankid_completed_at ? formatDate(agreement.bankid_completed_at) : '—'} />
                </>}
                <Info label="Aktiverat" value={agreement.activated_at ? formatDate(agreement.activated_at) : '—'} />
                {agreement.ends_at && <Info label="Slutdatum" value={formatDate(agreement.ends_at)} />}
              </div>

              {agreement.portalOnly ? <p className="mt-4 text-sm text-gray-400">Avtalet hanteras i OPS.</p> : <>
              <div className="mt-5">
                <div className="mb-2 text-sm font-medium text-white">Godkända villkor</div>
                <div className="space-y-2">
                  {(detail.acceptancesByAgreementId[agreement.id] ?? []).map((item) => (
                    <div key={item.id} className="rounded-2xl border border-white/10 bg-white/5 p-3 text-sm text-gray-300">
                      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                        <div>
                          <span className="font-medium text-white">
                            {acceptanceTypeLabel(item)}
                          </span>
                          <span className="ml-2 text-gray-400">
                            version {item.version ?? '—'}
                          </span>
                        </div>
                        <div className="text-xs text-gray-400">{formatDate(item.accepted_at)}</div>
                      </div>
                      <div className="mt-2 text-xs text-gray-400 break-all">
                        IP: {item.ip_address ?? '—'}
                      </div>
                    </div>
                  ))}

                  {(detail.acceptancesByAgreementId[agreement.id] ?? []).length === 0 && (
                    <div className="rounded-2xl border border-dashed border-white/10 bg-black/10 p-3 text-sm text-gray-400">
                      Inga godkännanden registrerade för avtalet.
                    </div>
                  )}
                </div>
              </div>

              {canAccessByRule(viewer, agreementAccess) && <div className="mt-5 flex justify-end">
                <Link
                  prefetch={false} href={`/admin/agreements/${encodeURIComponent(agreement.id)}`}
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 bg-white/5 px-4 text-sm hover:bg-white/10"
                >
                  Öppna avtal
                </Link>
              </div>}
              </>}
            </div>
          ))}

          {detail.agreements.length === 0 && (
            <div className="rounded-2xl border border-dashed border-gray-800 bg-black/20 p-3 sm:p-5 text-sm text-gray-400">
              Kunden har ännu inga avtal sparade.
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="rounded-3xl border border-gray-800 bg-gray-950 p-4 sm:p-6">
          <h2 className="text-xl font-semibold text-white">Sparade dokument</h2>
          <div className="mt-5 space-y-3">
            {detail.documents.map((document) => (
              <div key={document.id} className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="font-medium text-white">{document.title ?? document.file_name ?? document.document_type}</div>
                    <div className="mt-1 text-xs text-gray-400">
                      {document.document_type} • {formatDate(document.created_at)}
                    </div>
                  </div>
                </div>
              </div>
            ))}

            {detail.documents.length === 0 && (
              <div className="rounded-2xl border border-dashed border-gray-800 bg-black/20 p-4 text-sm text-gray-400">
                Inga dokument hittades för kunden.
              </div>
            )}
          </div>
        </section>

        <section className="rounded-3xl border border-gray-800 bg-gray-950 p-4 sm:p-6">
          <h2 className="text-xl font-semibold text-white">Aktivitet</h2>
          <div className="mt-5 space-y-3">
            {detail.activity.map((event) => (
              <div key={event.id} className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="font-medium text-white">{event.summary ?? event.event_type}</div>
                    <div className="mt-1 text-xs text-gray-400">{event.event_type}</div>
                  </div>
                  <div className="text-xs text-gray-400">{formatDate(event.event_at)}</div>
                </div>
              </div>
            ))}

            {detail.activity.length === 0 && (
              <div className="rounded-2xl border border-dashed border-gray-800 bg-black/20 p-4 text-sm text-gray-400">
                Ingen extra aktivitet loggad ännu.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function Kpi({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-3xl border border-gray-800 bg-gray-950 p-4 sm:p-6">
      <div className="text-xs text-gray-400">{label}</div>
      <div className="mt-2 text-2xl font-bold text-white">{value}</div>
    </div>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
      <div className="text-[11px] uppercase tracking-wide text-gray-400">{label}</div>
      <div className="mt-1 text-sm text-white">{value}</div>
    </div>
  )
}

function Badge({ label }: { label: string }) {
  return <span className="rounded-full border border-cyan-500/20 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-200">{label}</span>
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('sv-SE', {
    timeZone: 'Europe/Stockholm',
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}
function registrationLabel(status: string | null) {
  switch (status) {
    case 'verified': return 'Verifierad'
    case 'pending_verification': return 'Väntar på verifiering'
    case 'portal_email_confirmation_sent': return 'Bekräftelse skickad'
    case 'portal_existing_customer_linked': return 'Kundkonto kopplat'
    default: return status || 'Kundprofil saknas'
  }
}
