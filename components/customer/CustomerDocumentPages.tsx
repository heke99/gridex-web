"use client"

import { formatCustomerDate as formatDate } from '@/lib/customerPortal/display'
import EventLink from '@/components/customer/EventLink'
import type { CustomerDocument } from '@/lib/customerPortal/types'
import { useDocumentSectionPage, validDocumentCursor } from './useDocumentSectionPage'

type DocumentPage = { data: CustomerDocument[]; page?: { hasMore: boolean; nextCursor: string | null } }

function parsePage(value: unknown): DocumentPage {
  const page = value as DocumentPage | null
  if (!Array.isArray(page?.data) || !page.data.every(row => row && typeof row.id === 'string') ||
    (page.page && (typeof page.page.hasMore !== 'boolean' ||
      (page.page.hasMore ? !validDocumentCursor(page.page.nextCursor) : page.page.nextCursor !== null)))) {
    throw new Error('Invalid document page')
  }
  return page
}

function statusLabel(status: string | null | undefined) {
  switch (status) {
    case 'available':
    case 'published':
      return 'Publicerat'
    case 'sent':
      return 'Skickat'
    case 'draft':
      return 'Förbereds'
    default:
      return 'Status uppdateras'
  }
}

export default function CustomerDocumentPages({ initialPage, initialCursor, poaCursor }: {
  initialPage: DocumentPage | null
  initialCursor?: string
  poaCursor?: string
}) {
  const { page: result, cursor, href, load, busy, failed } = useDocumentSectionPage({
    key: 'document_cursor', endpoint: '/api/web/customer/documents', initialPage, initialCursor, companionCursor: poaCursor, parsePage,
  })
  const documents = result?.data ?? []
  const nextCursor = result?.page?.hasMore && result.page.nextCursor !== cursor ? result.page.nextCursor : null

  return (
    <div className="space-y-4" aria-busy={busy}>
      {documents.map((doc) => (
        <article key={JSON.stringify([doc.id, doc.version])} className="rounded-3xl border border-white/10 bg-black/30 p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <h2 className="text-lg font-semibold">{doc.title || doc.document_type || 'Dokument'}</h2>
              <p className="mt-1 text-sm text-white/60">
                Version {doc.version || '—'} • {formatDate(doc.created_at)}
              </p>
            </div>
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] text-white/70">
              {statusLabel(doc.status)}
            </span>
          </div>

          {(doc.download_url || doc.file_url) ? (
            <EventLink
              href={doc.download_url || doc.file_url || '#'}
              target="_blank"
              rel="noreferrer"
              eventType="customer.opened_document"
              entityType="document"
              entityId={doc.id}
              className="mt-5 inline-flex rounded-xl border border-white/10 px-4 py-2 text-sm text-white/80 transition hover:bg-white/5"
            >
              Öppna dokument
            </EventLink>
          ) : doc.status === 'available' || doc.status === 'published' ? (
            <p className="mt-4 text-sm text-white/60">Dokumentet är publicerat men går inte att öppna här. Kontakta kundtjänst om du behöver en kopia.</p>
          ) : null}
        </article>
      ))}

      {result === null && busy ? <p role="status">Hämtar dokument…</p> : result === null ? (
        <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-50/90" role="status">
          <p>Dokumenten kunde inte hämtas just nu.</p>
          <a href={href(cursor)} onClick={event => void load(event, cursor)} className="mt-2 inline-block underline">Försök hämta dokumenten igen</a>
        </div>
      ) : documents.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-white/10 bg-black/20 p-6 text-sm text-white/60">
          Inga dokument finns att visa ännu.
        </div>
      ) : null}
      {failed && <p role="alert" className="text-sm text-amber-200">Dokumentsidan kunde inte hämtas. Försök igen.</p>}
      {(cursor || nextCursor) && <nav aria-label="Dokumentsidor" className="flex flex-wrap gap-4">
        {cursor && <a href={href(null)} onClick={event => void load(event, null)} className="underline">Första dokumentsidan</a>}
        {nextCursor && <a href={href(nextCursor)} onClick={event => void load(event, nextCursor)}
          aria-disabled={busy} className="inline-flex rounded-xl border border-white/10 px-4 py-2 text-sm">
          {busy ? 'Hämtar dokument…' : 'Visa fler dokument'}
        </a>}
      </nav>}
    </div>
  )
}
