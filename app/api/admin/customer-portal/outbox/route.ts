import { NextResponse } from 'next/server'
import { getAdminContext } from '@/lib/admin/getAdminContext'
import { replayPortalWriteOutbox } from '@/lib/customerPortal/outbox'
import { isOpsError } from '@/lib/ops/errors'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    const ctx = await getAdminContext()
    const canReplay =
      ctx.isAdmin ||
      ctx.permissions.includes('integrations.write') ||
      ctx.permissions.includes('admin.access')
    if (!ctx.userId || !canReplay) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const body = await request.json().catch(() => null) as { id?: unknown; updatedAt?: unknown; reason?: unknown } | null
    const id = typeof body?.id === 'string' ? body.id.trim() : ''
    if (!id) return NextResponse.json({ error: 'Outbox-ID saknas.' }, { status: 400 })
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
        (body?.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 240))) {
      return NextResponse.json({ error: 'Ogiltigt omförsök.' }, { status: 400 })
    }
    const updatedAt = typeof body?.updatedAt === 'string' && body.updatedAt.length <= 64 ? body.updatedAt : undefined
    if (body?.updatedAt !== undefined && (!updatedAt || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(updatedAt)
      || !Number.isFinite(Date.parse(updatedAt)))) {
      return NextResponse.json({ error: 'Ogiltig version av köposten.' }, { status: 400 })
    }
    await replayPortalWriteOutbox(id, updatedAt, ctx.userId, typeof body?.reason === 'string' ? body.reason : undefined)
    return NextResponse.json({ ok: true, status: 'pending' })
  } catch (error) {
    if (isOpsError(error) && [404, 409].includes(error.status)) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    console.error('[admin.portal-outbox.replay] failed', error)
    return NextResponse.json(
      { error: 'Operationen kunde inte köas om.' },
      { status: 500 },
    )
  }
}
