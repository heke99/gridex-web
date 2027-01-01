import type { readPoaArchive } from '@/lib/ops/client/poaArchive'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/api/webBoundary'

type VerifiedPdf = Extract<Awaited<ReturnType<typeof readPoaArchive>>, { format: 'pdf' }>

export function poaPdfResponse(result: VerifiedPdf, signal: AbortSignal) {
  // Complete digest/reference validation happens before response creation.
  let index = 0
  let offset = 0
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({ pull(controller) {
    signal.throwIfAborted()
    const chunk = result.chunks[index]
    const end = Math.min(offset + 64 * 1024, chunk.byteLength)
    controller.enqueue(chunk.subarray(offset, end))
    offset = end
    if (offset === chunk.byteLength) {
      index++
      offset = 0
      if (index === result.chunks.length) controller.close()
    }
  } })
  return new Response(stream, { headers: { ...PRIVATE_NO_STORE_HEADERS, 'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="fullmakt-${result.reference}.pdf"`,
    'X-Gridex-Document-SHA256': result.sha256, 'X-Gridex-Verification-Reference': result.reference } })
}
