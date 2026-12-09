import type { SupabaseClient } from '@supabase/supabase-js'

export type CisActionOperation = 'retry' | 'cancel' | 'resend_signature'

export function cisDatabaseStatus(code: string): number {
  if (code === 'P0002') return 404
  if (code === '55000') return 409
  if (code === '22023' || code === '22P02') return 400
  return 500
}

const defaultReason: Record<CisActionOperation, string> = {
  retry: 'Operatören begärde ett nytt CIS-försök.',
  cancel: 'Operatören avbröt CIS-försöket.',
  resend_signature: 'Operatören begärde omskick av signeringsmejlet.',
}

export async function runCisActionOperation(supabase: SupabaseClient, params: {
  actionId: string
  operation: CisActionOperation
  actorId: string
  reason?: string
}) {
  const { data, error } = await supabase.rpc('gridex_decide_cis_action_v1', {
    p_action_id: params.actionId,
    p_operation: params.operation,
    p_actor: params.actorId,
    p_reason: params.reason?.trim() || defaultReason[params.operation],
  })
  if (error || data?.ok !== true) {
    const status = error ? cisDatabaseStatus(error.code) : 500
    const message = status === 409 ? 'Åtgärden är inte tillgänglig i nuvarande status. Läs in kön igen.' :
      status === 404 ? 'CIS-åtgärden hittades inte.' : 'CIS-åtgärden kunde inte sparas.'
    throw Object.assign(new Error(message), { status })
  }
  return { ok: true, createdActionId: typeof data.createdActionId === 'string' ? data.createdActionId : null }
}
