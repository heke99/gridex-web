import { randomUUID } from 'crypto'
import Link from 'next/link'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import type { OpsPortalIdentity } from '@/lib/ops/client/portal'
import { isOpsError } from '@/lib/ops/errors'
import {
  getOpsPortalIdentityForUser,
  getPortalInvoiceDetail,
  getPortalSession,
  getVerifiedContractContext,
} from '@/lib/customerPortal/service'
import { customerSupportStatusLabel } from '@/packages/mobile-foundation/src/customerDetails'
import { addSupportMessageAction } from './actions'
import CreateSupportForm from '@/components/support/CreateSupportForm'
import AttachmentUpload from '@/components/support/AttachmentUpload'
import CustomerSupportHistory from '@/components/support/CustomerSupportHistory'
import { readSupportHistory, supportMessagePage, type SupportHistoryPage, type SupportSection } from '@/lib/support/customerHistory'
import {
  previewTermination,
  fetchOpsCustomerSupportCase,
  listOpsCustomerSupportCases,
  validSupportReference,
} from '@/lib/ops/client/customerSupport'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—'

  return new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

function isTicketClosed(status: string) {
  return status === 'resolved' || status === 'closed'
}

function getClosedTicketMessage(status: string) {
  if (status === 'resolved') {
    return 'Detta ärende är markerat som löst. Du kan läsa svaret nedan. Om du fortfarande behöver hjälp kan du skapa ett nytt ärende.'
  }

  if (status === 'closed') {
    return 'Detta ärende är avslutat. Tidigare meddelanden finns kvar här för din överblick.'
  }

  return ''
}

function getStatusBadgeClass(status: string) {
  switch (status) {
    case 'received':
      return 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
    case 'in_progress':
      return 'border-blue-500/30 bg-blue-500/10 text-blue-200'
    case 'resolved':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
    case 'closed':
      return 'border-white/10 bg-white/5 text-white/70'
    default:
      return 'border-white/10 bg-white/5 text-white/70'
  }
}

function statusMessage(status?: string) {
  switch (status) {
    case 'message-sent':
      return 'Ditt meddelande har skickats.'
    default:
      return null
  }
}

async function SupportSectionHistory({ identity, reference, fallbackHref, cursor, section, initial }: {
  identity: OpsPortalIdentity
  reference: string
  fallbackHref: string
  cursor?: string
  section: SupportSection
  initial?: SupportHistoryPage | null
}) {
  const page = !cursor && initial ? initial : await readSupportHistory(identity, reference, section, cursor).catch(() => null)
  return <CustomerSupportHistory key={`${reference}:${section}:${cursor ?? ''}`} section={section} reference={reference}
    initial={page} initialCursor={cursor ?? null} fallbackHref={fallbackHref} />
}

type SupportParams = { status?: string; request?: string | string[]; invoice?: string | string[]; contract?: string | string[]; cursor?: string | string[]; case?: string | string[]; message_cursor?: string | string[]; attachment_cursor?: string | string[] }

export default async function DashboardSupportPage({ searchParams }: { searchParams?: Promise<SupportParams> }) {
  const session = await getPortalSession()
  const { supabase, user } = session
  const params = (await searchParams) ?? {}
  const banner = statusMessage(params.status)
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  const invoice = params.contract === undefined && typeof params.invoice === 'string' && /^[A-Za-z0-9_-]{1,240}$/.test(params.invoice)
    ? await getPortalInvoiceDetail(params.invoice).catch(() => null) : null

  const context = typeof params.contract === 'string' && params.invoice === undefined
    ? await getVerifiedContractContext(params.contract, session).catch(() => null) : null
  const contract = context?.site ? {
    reference: context.contract.contract_reference,
    name: context.contract.contract_name || context.contract.contract_reference,
    facilityReference: context.site.site_reference,
    facility: [context.site.address, context.site.city].filter(Boolean).join(', ') || context.site.facility_id || context.site.site_reference,
  } : null
  const termination = params.request === 'termination'
  const contextUnavailable = (params.contract !== undefined || termination) && !contract
  const ended = termination && context?.contract.lifecycle === 'ended'
  const createTicketRequestId = randomUUID()
  const notice = termination && contract && !ended
    ? await previewTermination(identity, contract.reference, contract.facilityReference, 'notice-preview:' + randomUUID()).catch(() => null)
    : null

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-6">
        <h1 className="text-2xl font-semibold">Support</h1>
        <p className="mt-2 text-sm text-white/60">
          Här kan du skapa nya ärenden, följa tidigare kontakt och läsa svar från kundservice.
        </p>
      </div>

      {banner ? (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100" aria-live="polite">
          {banner}
        </div>
      ) : null}

      {params.invoice && !invoice && !contextUnavailable && <p role="status" className="text-sm text-amber-100">Fakturan kunde inte verifieras. Du kan fortfarande skapa ett allmänt ärende.</p>}
      {contextUnavailable && <p role="status" className="text-sm text-amber-100">
        Avtalet och anläggningen kunde inte verifieras. <Link href="/dashboard/contracts" className="underline">Öppna Mina avtal</Link> eller <Link href="/dashboard/support" className="underline">skapa ett allmänt ärende</Link>.
      </p>}
      {ended && <p role="status">Avtalet är redan avslutat. <Link href="/dashboard/support" className="underline">Kontakta kundservice</Link> om uppgifterna inte stämmer.</p>}
      {termination && contract && !ended && !notice && <p role="alert">Vi kan inte kontrollera din uppsägning just nu. Läs in sidan igen eller kontakta kundservice.</p>}
      {notice?.status === 'confirmed' && <p role="status">Uppsägningen är registrerad. Avtalets slutdatum är {notice.end_date}.</p>}
      {notice?.status === 'case' && <p role="status">Du har redan ett ärende för avtalet. <Link className="underline" href={'/dashboard/support?case=' + notice.case_reference + '#' + notice.case_reference}>Öppna uppsägningsärendet</Link></p>}
      {!contextUnavailable && !ended && (!termination || notice?.status === 'available' || notice?.status === 'needs_review' || notice?.status === 'legacy') && <CreateSupportForm notice={notice} termination={termination} key={createTicketRequestId} requestId={createTicketRequestId} account={user.id} invoice={invoice} contract={contract} />}

      <Suspense fallback={<p role="status">Hämtar ärenden…</p>}>
        <SupportHistory identity={identity} params={params} />
      </Suspense>
    </div>
  )
}

async function SupportHistory({ identity, params }: { identity: OpsPortalIdentity; params: SupportParams }) {
  const cursor = typeof params.cursor === 'string' ? params.cursor : null
  const reference = typeof params.case === 'string' ? params.case : null
  if (params.case !== undefined && !validSupportReference(reference)) return <p role="status">Ärendet hittades inte. <Link href="/dashboard/support" className="underline">Till ärendehistoriken</Link></p>
  const result = await (reference
    ? fetchOpsCustomerSupportCase(identity, reference).then(({ data, nextCursor }) => ({
        data: [data], page: { has_more: false, next_cursor: null }, messages: supportMessagePage({ data: data.messages, nextCursor }),
      }))
    : listOpsCustomerSupportCases(identity, { limit: 5, ...(cursor ? { cursor } : {}) }).then(list => ({ ...list, messages: null }))
  ).catch((error: unknown) => ({ missing: isOpsError(error) && [400, 403, 404].includes(error.status) }))
  if ('missing' in result) return (
    <p role="status">
      {reference && result.missing ? 'Ärendet hittades inte.' : 'Ärendena kunde inte hämtas just nu.'}{' '}
      <Link href="/dashboard/support" className="underline">Till ärendehistoriken</Link>
    </p>
  )
  const tickets = result.data
  return (
    <>
      {params.status === 'created' && reference && tickets.some(ticket => ticket.case_reference === reference) && (
        <div role="status" className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100">
          Ditt ärende har skapats. <Link href={`/dashboard/support?${new URLSearchParams({ case: reference })}#${reference}`} className="underline">Ärendereferens {reference}</Link>
        </div>
      )}
      <div className="space-y-4">
        {tickets.map(ticket => {
          const closed = isTicketClosed(ticket.status)
          const expanded = params.case === ticket.case_reference
          const detailQuery = new URLSearchParams()
          if (cursor) detailQuery.set('cursor', cursor)
          if (!expanded) detailQuery.set('case', ticket.case_reference)
          const retryQuery = new URLSearchParams(detailQuery)
          retryQuery.set('case', ticket.case_reference)
          const messageCursor = expanded && typeof params.message_cursor === 'string' ? params.message_cursor : undefined
          const attachmentCursor = expanded && typeof params.attachment_cursor === 'string' ? params.attachment_cursor : undefined
          if (messageCursor) retryQuery.set('message_cursor', messageCursor)
          if (attachmentCursor) retryQuery.set('attachment_cursor', attachmentCursor)
          const retryHref = `/dashboard/support?${retryQuery}#${ticket.case_reference}`
          const detailHref = `/dashboard/support${detailQuery.size ? `?${detailQuery}` : ''}#${ticket.case_reference}`

          return (
            <section
              key={ticket.case_reference}
              id={ticket.case_reference}
              className="scroll-mt-24 rounded-3xl border border-white/10 bg-black/30 p-5 sm:p-6"
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold">{ticket.title}</h2>
                    <span
                      className={`rounded-full border px-2.5 py-1 text-[11px] ${getStatusBadgeClass(
                        ticket.status
                      )}`}
                    >
                      {customerSupportStatusLabel(ticket.status)}
                    </span>
                  </div>
                </div>

                <div className="text-xs text-white/45">
                  Skapad {formatDate(ticket.created_at)}
                </div>
              </div>

              {ticket.description ? (
                <div className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="text-xs text-white/45">Beskrivning</div>
                  <div className="mt-2 whitespace-pre-wrap text-sm text-white/85">
                    {ticket.description}
                  </div>
                </div>
              ) : null}

              <Link href={detailHref} prefetch={false}
                aria-expanded={expanded}
                className="mt-4 inline-flex rounded-xl border border-white/10 px-4 py-2 text-sm">
                {expanded ? 'Dölj ärende' : 'Öppna ärende'}
              </Link>

              {expanded && (
                <>
                  {closed && <p className="mt-4 text-sm text-white/70">{getClosedTicketMessage(ticket.status)}</p>}
                  <section className="mt-5 space-y-3">
                    <h3 className="font-semibold">Meddelanden</h3>
                    <Suspense fallback={<p role="status">Hämtar meddelanden…</p>}>
                      <SupportSectionHistory section="messages" identity={identity} reference={ticket.case_reference} fallbackHref={retryHref} cursor={messageCursor} initial={result.messages} />
                    </Suspense>
                  </section>
                  {!closed && (
                    <form action={addSupportMessageAction} className="mt-5 space-y-3">
                      <input type="hidden" name="ticket_id" value={ticket.case_reference} />
                      <input type="hidden" name="client_request_id" value={randomUUID()} />
                      {cursor && <input type="hidden" name="cursor" value={cursor} />}
                      <div>
                        <label className="mb-2 block text-xs text-white/60" htmlFor="support-message">
                          Skriv ett meddelande
                        </label>
                        <textarea
                          id="support-message"
                          name="body"
                          maxLength={8000}
                          required
                          placeholder="Skriv ditt meddelande"
                          className="min-h-[120px] w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-3"
                        />
                      </div>
                      <button className="h-11 w-full rounded-xl bg-white px-4 text-sm font-semibold text-black sm:w-auto">
                        Skicka meddelande
                      </button>
                    </form>
                  )}
                  <section className="mt-5 space-y-3">
                    <h3 className="font-semibold">Bilagor</h3>
                    <Suspense fallback={<p role="status">Hämtar bilagor…</p>}>
                      <SupportSectionHistory section="attachments" identity={identity} reference={ticket.case_reference} fallbackHref={retryHref} cursor={attachmentCursor} />
                    </Suspense>
                    {!closed && <AttachmentUpload endpoint={`/api/customer-support/cases/${ticket.case_reference}/attachments`} />}
                  </section>
                </>
              )}
            </section>
          )
        })}

        {tickets.length === 0 && (
          <div className="rounded-3xl border border-dashed border-white/10 bg-black/20 p-5 text-sm text-white/60 sm:p-6">
            Inga supportärenden ännu. Skapa ett ärende ovan om du behöver hjälp med avtal, faktura, flytt eller anläggningsuppgifter.
          </div>
        )}
      </div>
      {cursor || result.page.has_more ? (
        <nav aria-label="Ärendesidor" className="flex flex-wrap gap-4 text-sm text-cyan-200">
          {cursor ? <Link href="/dashboard/support">Senaste ärendena</Link> : null}
          {result.page.has_more && result.page.next_cursor ? (
            <Link href={`/dashboard/support?cursor=${encodeURIComponent(result.page.next_cursor)}`}>
              Fler ärenden
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  )
}
