import { privateJsonResponse } from '@/lib/api/webBoundary'
import { CustomerPortalAccessError, getOpsPortalIdentityForUser, getPortalSession } from '@/lib/customerPortal/service'
import { isOpsError } from '@/lib/ops/errors'
import { readSupportHistory } from '@/lib/support/customerHistory'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const query = new URL(request.url).searchParams
  const section = query.get('section')
  const cursor = query.get('cursor')
  if ((section !== 'messages' && section !== 'attachments') || query.getAll('section').length !== 1 ||
    query.getAll('cursor').length > 1 || (cursor !== null && (!cursor.trim() || cursor.length > 2048)) ||
    [...query.keys()].some(key => key !== 'section' && key !== 'cursor')) {
    return privateJsonResponse({ error: 'Ogiltig sidläsning.' }, { status: 400 })
  }
  try {
    const { supabase, user } = await getPortalSession()
    const { reference } = await params
    const identity = await getOpsPortalIdentityForUser(supabase, user)
    request.signal.throwIfAborted()
    return privateJsonResponse(await readSupportHistory(identity, reference, section, cursor ?? undefined, request.signal))
  } catch (error) {
    if (error instanceof CustomerPortalAccessError) return privateJsonResponse({ error: 'Logga in för att fortsätta.' }, { status: 401 })
    if (isOpsError(error) && [400, 403, 404].includes(error.status)) {
      return privateJsonResponse({ error: 'Sidan för ärendet kunde inte öppnas.' }, { status: 404 })
    }
    return privateJsonResponse({ error: 'Ärendet kan inte hämtas just nu.' }, { status: 503 })
  }
}
