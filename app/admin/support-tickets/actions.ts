'use server'

import { revalidatePath } from 'next/cache'
import { createSupabaseServerActionClient } from '@/lib/supabase/server'

const ALLOWED_STATUSES = new Set([
  'open',
  'waiting_on_internal',
  'waiting_on_customer',
  'resolved',
  'closed',
])

function pick(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

async function assertSupportManagePermission() {
  const supabase = await createSupabaseServerActionClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('Unauthorized')
  }

  const { data: permissionData, error } = await supabase.rpc(
    'gridex_my_permissions_v1'
  )

  if (error) {
    throw new Error(error.message)
  }

  const permissions = Array.isArray(permissionData)
    ? permissionData.filter((value): value is string => typeof value === 'string')
    : []

  const allowed =
    permissions.includes('support_tickets.manage') ||
    permissions.includes('admin.access')

  if (!allowed) {
    throw new Error('Forbidden')
  }

  return { supabase, user }
}

export async function assignSupportTicketAction(formData: FormData) {
  const { supabase, user } = await assertSupportManagePermission()

  const ticketId = pick(formData, 'ticket_id')

  if (!ticketId) {
    throw new Error('Missing ticket_id')
  }

  const { error } = await supabase
    .from('customer_support_tickets')
    .update({
      assigned_user_id: user.id,
      status: 'waiting_on_internal',
      updated_at: new Date().toISOString(),
    })
    .eq('id', ticketId)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/admin/support-tickets')
}

export async function updateSupportTicketStatusAction(formData: FormData) {
  const { supabase } = await assertSupportManagePermission()

  const ticketId = pick(formData, 'ticket_id')
  const status = pick(formData, 'status')

  if (!ticketId || !status) {
    throw new Error('Missing ticket_id or status')
  }

  if (!ALLOWED_STATUSES.has(status)) {
    throw new Error('Invalid status')
  }

  const closedAt =
    status === 'resolved' || status === 'closed'
      ? new Date().toISOString()
      : null

  const { error } = await supabase
    .from('customer_support_tickets')
    .update({
      status,
      closed_at: closedAt,
      updated_at: new Date().toISOString(),
    })
    .eq('id', ticketId)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/admin/support-tickets')
}

export async function saveLocalSupportNote(formData: FormData): Promise<'saved' | 'invalid' | 'conflict' | 'missing' | 'unavailable'> {
  const { supabase } = await assertSupportManagePermission()
  const ticketId = pick(formData, 'ticket_id'), operation = pick(formData, 'operation'), body = pick(formData, 'body')
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
  if (!uuid.test(ticketId) || !uuid.test(operation) || !body || body.length > 4000) return 'invalid'

  const { data, error } = await supabase.rpc('gridex_save_local_support_note', {
    p_ticket: ticketId, p_operation: operation, p_body: body,
  })
  if (error) return error.code === '23505' ? 'conflict' : 'unavailable'
  if (data === null) return 'missing'
  if (data !== operation) return 'unavailable'
  revalidatePath('/admin/support-tickets')
  return 'saved'
}
