import { CustomerPortalAccessError, getOpsPortalIdentityForUser, getPortalSession } from '@/lib/customerPortal/service'
import { downloadOpsCustomerSupportAttachment } from '@/lib/ops/client/customerSupport'
import { isOpsError } from '@/lib/ops/errors'
import { withAbort } from '@/lib/ops/httpSafety'
import { attachmentError } from '@/lib/support/attachmentRequest'

export const runtime = 'nodejs'
export async function GET(request: Request, { params }: { params: Promise<{ reference: string; attachment: string }> }) {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8_000)])
  try {
    signal.throwIfAborted()
    const { supabase, user } = await withAbort(getPortalSession(signal), signal)
    const identity = await withAbort(getOpsPortalIdentityForUser(supabase, user), signal)
    const { reference, attachment } = await withAbort(params, signal)
    const file = await downloadOpsCustomerSupportAttachment(identity, reference, attachment, signal)
    signal.throwIfAborted()
    return new Response(Buffer.from(file.bytes), { headers: {
      'Content-Type': file.mimeType, 'Content-Disposition': 'attachment', 'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'", 'Referrer-Policy': 'no-referrer',
    } })
  } catch (error) {
    if (request.signal.aborted) return attachmentError(499, 'attachment_download_cancelled')
    if (signal.aborted) return attachmentError(504, 'attachment_download_timeout')
    if (error instanceof CustomerPortalAccessError) return attachmentError(401, 'sign_in_required')
    if (isOpsError(error)) return attachmentError(error.status ?? 503, 'attachment_download_failed')
    throw error
  }
}
