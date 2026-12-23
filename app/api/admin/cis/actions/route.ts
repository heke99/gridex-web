import { canOperate } from '@/lib/admin/operationsAccess'
import { NextResponse } from 'next/server'
import { getAdminContext } from '@/lib/admin/getAdminContext'
import {
  runCisActionOperation,
  type CisActionOperation,
} from '@/lib/integrations/cisActions'
import { supabaseService } from '@/lib/supabase/service'
import { readWebJson } from '@/lib/api/webBoundary'
import { object } from '@/lib/customerPortal/writeValidation'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type ApiError = Error & { status?: number }

function isOperation(value: unknown): value is CisActionOperation {
  return value === 'retry' || value === 'cancel' || value === 'resend_signature'
}

export async function POST(req: Request) {
  try {
    const ctx = await getAdminContext()
    if (!ctx.userId || !(canOperate(ctx,'sync') || canOperate(ctx,'signature'))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const parsed = await readWebJson<unknown>(req)
    if (!parsed.ok) return parsed.response
    const body = object(parsed.value) ?? {}
    const actionId = typeof body.actionId === 'string' ? body.actionId.trim() : ''

    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(actionId) || !isOperation(body.operation) ||
        (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 240))) {
      return NextResponse.json(
        { error: 'Missing actionId or invalid operation.' },
        { status: 400 }
      )
    }
    if (!canOperate(ctx,body.operation === 'resend_signature' ? 'signature' : 'sync')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    const result = await runCisActionOperation(supabaseService, {
      actionId,
      operation: body.operation,
      actorId: ctx.userId,
      reason: body.reason,
    })

    return NextResponse.json(result)
  } catch (err) {
    const error = err as ApiError
    return NextResponse.json(
      { error: error.message ?? 'CIS operation failed.' },
      { status: error.status ?? 500 }
    )
  }
}
