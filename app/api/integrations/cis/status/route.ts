import { NextResponse } from 'next/server'
import { verifyIntegrationRequest } from '@/lib/integrations/auth'
import { supabaseService } from '@/lib/supabase/service'
import { cisDatabaseStatus } from '@/lib/integrations/cisActions'
import { readWebJson } from '@/lib/api/webBoundary'
import { object, text } from '@/lib/customerPortal/writeValidation'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type ApiError = Error & { status?: number }

function mapCisStatus(input: string) {
  switch (input) {
    case 'waiting_for_cis':
      return 'waiting_for_cis'
    case 'waiting_for_signature':
      return 'waiting_for_signature'
    case 'signed':
      return 'signed'
    case 'activation_pending':
      return 'activation_pending'
    case 'active':
      return 'active'
    case 'rejected':
    case 'rejected_by_cis':
      return 'rejected_by_cis'
    case 'failed':
      return 'failed'
    default:
      return null
  }
}

const deliveryStatus: Record<string, string> = { signature_email_sent: 'sent', signature_email_delivered: 'delivered', signature_email_failed: 'failed' }
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export async function POST(req: Request) {
  const auth = verifyIntegrationRequest(req)

  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.message },
      { status: auth.status }
    )
  }

  try {
    const parsed = await readWebJson<unknown>(req)
    if (!parsed.ok) return parsed.response
    const body = object(parsed.value) ?? {}
    const signupOrderId = typeof body.signupOrderId === 'string' ? body.signupOrderId.trim() : ''
    const cisStatus = text(body.status, 60) ?? ''

    if (!uuid.test(signupOrderId) || !cisStatus) {
      return NextResponse.json(
        { error: 'Missing signupOrderId or status.' },
        { status: 400 }
      )
    }

    if (Object.hasOwn(deliveryStatus, cisStatus)) {
      const actionId = body.actionId ?? null
      const occurredAt = body.occurredAt ?? null
      const reference = body.eventReference ?? null
      if ((actionId !== null && (typeof actionId !== 'string' || !uuid.test(actionId))) ||
        (occurredAt !== null && (typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt)))) ||
        (reference !== null && (typeof reference !== 'string' || reference.length > 240))) {
        return NextResponse.json({ error: 'Ogiltigt leveranskvitto från CIS.' }, { status: 400 })
      }
      const { data, error } = await supabaseService.rpc('gridex_record_cis_signing_email_v1', {
        p_order_id: signupOrderId, p_status: deliveryStatus[cisStatus], p_action_id: actionId,
        p_occurred_at: occurredAt === null ? null : new Date(occurredAt).toISOString(), p_reference: reference,
      })
      if (error) throw Object.assign(new Error('Leveranskvittot kunde inte sparas.'), { status: cisDatabaseStatus(error.code) })
      return NextResponse.json({ ok: true, status: data?.status, deliveryStatus: deliveryStatus[cisStatus], applied: data?.applied === true })
    }

    const mappedStatus = mapCisStatus(cisStatus)
    if (!mappedStatus) return NextResponse.json({ error: 'Okänd CIS-status.' }, { status: 400 })
    const { data, error } = await supabaseService.rpc(
      'gridex_apply_cis_order_status_v1',
      {
        p_order_id: signupOrderId,
        p_status: mappedStatus,
        p_cis_status: cisStatus,
        p_customer_reference: text(body.cisCustomerRef, 240),
        p_contract_reference: text(body.cisContractRef, 240),
        p_summary: text(body.summary, 500),
      }
    )

    if (error) {
      throw Object.assign(new Error('CIS-orderns status kunde inte sparas.'), { status: cisDatabaseStatus(error.code) })
    }

    return NextResponse.json({ ok: true, status: data })
  } catch (err) {
    const error = err as ApiError
    return NextResponse.json(
      { error: error.message ?? 'CIS status webhook failed.' },
      { status: error.status ?? 500 }
    )
  }
}
