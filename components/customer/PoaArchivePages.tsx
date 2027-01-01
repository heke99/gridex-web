'use client'

import { powerOfAttorneyScopeLabel, powerOfAttorneyStatusLabel } from '@/packages/mobile-foundation/src/customerDetails'
import type { PoaArchiveList } from '@/lib/ops/client/poaArchive'
import { useDocumentSectionPage, validDocumentCursor } from './useDocumentSectionPage'

type ArchivePage = Pick<PoaArchiveList, 'data' | 'page'>
const archiveEndpoint = '/api/web/customer/powers-of-attorney/evidence'

const unavailableMessage = 'Dokumentet kan inte hämtas just nu. Kontakta kundtjänst om du behöver hjälp.'
const archiveMessages: Record<ArchivePage['data'][number]['archive_status'], string> = {
  missing: 'Det finns ännu inget arkiverat fullmaktsdokument.',
  incomplete_evidence: 'Fullmaktsdokumentet saknar verifieringsuppgifter och kan inte hämtas. Kontakta kundtjänst om du behöver hjälp.',
  archived_unverified: unavailableMessage,
  unavailable: unavailableMessage,
}

function parsePage(value: unknown): ArchivePage {
  const page = value as ArchivePage | null
  if (!Array.isArray(page?.data) || !page.data.every(row => row && typeof row.power_of_attorney_reference === 'string') ||
    typeof page.page?.has_more !== 'boolean' ||
    (page.page.has_more ? !validDocumentCursor(page.page.next_cursor) : page.page.next_cursor !== null)) {
    throw new Error('Invalid archive page')
  }
  return page
}

export default function PoaArchivePages({ initialPage, initialCursor, documentCursor }: {
  initialPage: ArchivePage | null; initialCursor?: string; documentCursor?: string
}) {
  const { page: result, cursor, href, load, busy, failed } = useDocumentSectionPage({
    key: 'poa_cursor', endpoint: `${archiveEndpoint}?limit=20`, initialPage, initialCursor, companionCursor: documentCursor, parsePage,
  })

  if (!result) {
    return (
      <section className="rounded-3xl border border-white/10 bg-black/30 p-6" aria-labelledby="poa-archive-heading">
        <h2 id="poa-archive-heading" className="text-lg font-semibold">Mina fullmakter</h2>
        {busy ? <p role="status">Hämtar fullmakter…</p> : <>
          <p className="mt-3 text-sm text-white/60">Fullmaktsdokumenten kan inte hämtas just nu.</p>
          <a href={href(cursor)} onClick={event => void load(event, cursor)} className="mt-2 inline-block underline">Försök hämta fullmakterna igen</a>
        </>}
      </section>
    )
  }
  const nextCursor = result.page.has_more && result.page.next_cursor !== cursor ? result.page.next_cursor : null
  return (
    <section className="space-y-4" aria-labelledby="poa-archive-heading" aria-busy={busy}>
      <h2 id="poa-archive-heading" className="text-lg font-semibold">Mina fullmakter</h2>
      {result.data.map(item => {
        const download = item.archive_status === 'archived_unverified' ? item.download_url : null
        return (
          <article key={item.power_of_attorney_reference} className="rounded-3xl border border-white/10 bg-black/30 p-6">
            <h3 className="font-medium">Fullmakt</h3>
            <dl className="mt-2 space-y-1 break-words text-sm text-white/75">
              {item.consent_status && <div><dt className="inline">Status </dt><dd className="inline">{powerOfAttorneyStatusLabel(item.consent_status)}</dd></div>}
              {item.signed_scopes && <div><dt className="inline">Omfattning vid godkännandet </dt><dd className="inline">{item.signed_scopes.map(powerOfAttorneyScopeLabel).join(', ') || 'Inga befogenheter'}</dd></div>}
              {item.contract_reference && <div><dt className="inline">Avtal </dt><dd className="inline">{item.contract_reference}</dd></div>}
              {item.facility_reference && <div><dt className="inline">Anläggning </dt><dd className="inline">{item.facility_reference}</dd></div>}
            </dl>
            {item.verification_reference ? (
              <p className="mt-2 break-all text-xs text-white/60">Verifikationsnummer: {item.verification_reference}</p>
            ) : null}
            {download ? (
              <>
                <p className="mt-2 text-sm text-white/60">PDF-filens kontrollsumma kontrolleras när du hämtar dokumentet.</p>
                <a href={download} className="mt-4 inline-flex rounded-xl border border-white/10 px-4 py-2 text-sm text-white/80 transition hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-4"
                  aria-label={`Ladda ned fullmakt ${item.verification_reference} som PDF`}>Ladda ned fullmakt (PDF)</a>
              </>
            ) : (
              <p className="mt-3 text-sm text-white/60">{archiveMessages[item.archive_status] ?? unavailableMessage}</p>
            )}
          </article>
        )
      })}
      {result.data.length === 0 ? <p className="text-sm text-white/60">Inga fullmaktsdokument finns att visa ännu.</p> : null}
      {failed && <p role="alert" className="text-sm text-amber-200">Nästa sida kunde inte hämtas. Försök igen.</p>}
      {(cursor || nextCursor) && <nav aria-label="Fullmaktssidor" className="flex flex-wrap gap-4">
        {cursor && <a href={href(null)} onClick={event => void load(event, null)} className="underline">Första fullmaktssidan</a>}
        {nextCursor && <a href={href(nextCursor)} onClick={event => void load(event, nextCursor)}
          aria-disabled={busy}
          className="inline-flex rounded-xl border border-white/10 px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-4">
          {busy ? 'Hämtar fullmakter…' : 'Visa fler fullmakter'}
        </a>}
      </nav>}
    </section>
  )
}
