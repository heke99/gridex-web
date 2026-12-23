import Link from 'next/link'
import CustomerDocumentPages from '@/components/customer/CustomerDocumentPages'
import { readInvoiceCursor } from '@/lib/customerPortal/invoicePagination'
import PoaArchiveDocuments, { loadPoaArchiveDocuments } from '@/components/customer/PoaArchiveDocuments'
import { CustomerPortalAccessError, getCanonicalCustomerResource, getContractDocumentHistory } from '@/lib/customerPortal/service'
import { formatCustomerDate } from '@/lib/customerPortal/display'
import type { CustomerDocument } from '@/lib/customerPortal/types'
import type { Metadata } from 'next'

// Private page: ensure search engines do not index this page
export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

export const dynamic = 'force-dynamic'

export default async function DashboardDocumentsPage({ searchParams }: { searchParams: Promise<{ poa_cursor?: string | string[]; document_cursor?: string | string[]; contract?: string | string[] }> }) {
  const { poa_cursor: cursor, document_cursor, contract } = await searchParams
  if (contract !== undefined) {
    const result = typeof contract === 'string' ? await getContractDocumentHistory(contract).catch(error => {
      if (error instanceof CustomerPortalAccessError) throw error
      return null
    }) : null
    return <section className="space-y-4 rounded-3xl border border-white/10 bg-white/5 p-6">
      <h1 className="text-2xl font-semibold">Avtalsdokument</h1>
      {result ? <>
        <p>{result.contract.contract_name || result.contract.contract_reference}</p>
        {result.documents.map(document => <article key={JSON.stringify([document.id, document.version])} className="rounded-2xl border border-white/10 p-4">
          <h2 className="font-semibold">{document.title || 'Avtalsdokument'}</h2>
          <p className="text-sm text-white/70">Version {document.version || 'saknas'} · {formatCustomerDate(document.created_at)}</p>
          {document.version && document.download_url
            ? <a href={`${document.download_url}&${new URLSearchParams({ contract: result.contract.contract_reference })}`} target="_blank" rel="noreferrer" className="mt-2 inline-block text-cyan-300 underline">Öppna version {document.version}</a>
            : <p className="mt-2 text-sm">Dokumentet går inte att öppna här.</p>}
        </article>)}
        {result.documentListIncomplete && <p role="status">Alla avtalsdokument kunde inte hämtas just nu.</p>}
        {result.unlinkedDocuments && <p role="status">För vissa dokument saknas uppgift om vilket avtal de hör till.</p>}
        {(result.unlinkedDocuments || result.documentListIncomplete) ?
          <Link href="/dashboard/documents" className="block text-cyan-300 underline">Visa alla mina dokument</Link> :
          result.documents.length === 0 && <p role="status">Inga dokument för avtalet finns att visa.</p>}
        <Link href={`/dashboard/support?${new URLSearchParams({ contract: result.contract.contract_reference })}`} className="inline-block text-cyan-300 underline">Be om hjälp med avtalsdokumenten</Link>
      </> : <p role="status">Avtalet kunde inte verifieras. Försök igen från Mina avtal.</p>}
      <Link href="/dashboard/contracts" className="block text-cyan-300 underline">Till Mina avtal</Link>
    </section>
  }
  const archive = loadPoaArchiveDocuments(cursor)
  let documentCursor: string | undefined
  let resource: Awaited<ReturnType<typeof getCanonicalCustomerResource>> | null = null
  try {
    documentCursor = readInvoiceCursor(typeof document_cursor === 'string' ? [document_cursor] : document_cursor ?? []) ?? undefined
    resource = await getCanonicalCustomerResource('documents', undefined, documentCursor ? new URLSearchParams({ cursor: documentCursor }) : undefined)
  } catch (error) {
    if (error instanceof CustomerPortalAccessError) throw error
  }

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-2xl font-semibold">Mina dokument</h1>
        <p className="mt-2 text-sm text-white/60">
          Här visas avtal, fullmakter, villkor, ångerrättsinformation och andra dokument som är kopplade till din kundprofil.
        </p>
      </div>

      <PoaArchiveDocuments data={archive} initialCursor={typeof cursor === 'string' ? cursor : undefined} documentCursor={documentCursor} />

      <CustomerDocumentPages key={documentCursor ?? 'first'} initialPage={resource && { data: resource.data as CustomerDocument[], page: resource.page }}
        initialCursor={documentCursor} poaCursor={typeof cursor === 'string' ? cursor : undefined} />
    </div>
  )
}
