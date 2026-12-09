'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { canManageCustomerMessages, customerMessagePublishPermission, isCustomerMessageAudience, maximumCustomerMessageGroup } from '@/lib/admin/customerMessageAccess'
import { requireAdminAccess } from '@/lib/admin/guards'
import { customerMessagesEnabled } from '@/lib/customerPortal/customerMessages'
import { customerPushChannel, customerPushEnabled } from '@/lib/mobile/pushDelivery'
import { notificationTimestamp } from '@/lib/customerPortal/notificationData'
import { supabaseService } from '@/lib/supabase/service'
import { notificationAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'

const path = '/admin/customer-messages'
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
function text(form: FormData, key: string) {
  const value = form.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

export async function createCustomerMessageDraft(form: FormData) {
  const actor = await requireAdminAccess()
  if (!actor.userId || !canManageCustomerMessages(actor, 'customer_messages.draft')) throw new Error('Behörighet saknas.')
  const title = text(form, 'title'), body = text(form, 'body'), recipient = text(form, 'recipient')
  const audience = text(form, 'audience'), entityType = text(form, 'target_type'), reference = text(form, 'target_reference')
  const group = text(form, 'recipient_numbers')
  if (group.length > maximumCustomerMessageGroup * 162) redirect(`${path}?error=invalid`)
  const groupInputs = group.split(/\r\n|\n|\r/).map(number => number.trim()).filter(Boolean)
  const groupNumbers = [...new Set(groupInputs)]
  const bulk = audience === 'all_linked' || audience === 'group'
  const target = notificationAppTarget(entityType, reference)
  const scheduled = text(form, 'send_at'), expiry = text(form, 'expires_at')
  const sendAt = notificationTimestamp(scheduled), expiresAt = notificationTimestamp(expiry)
  if (!title || title.length > 120 || !body || body.length > 4000 || !isCustomerMessageAudience(audience) ||
    (bulk ? Boolean(recipient || entityType || reference) : !recipient || recipient.length > 160) ||
    (audience === 'group' ? groupNumbers.length < 2 || groupInputs.length > maximumCustomerMessageGroup || groupNumbers.some(number => number.length > 160) : Boolean(group)) ||
    ((entityType || reference) && !target) || (scheduled && !sendAt) || (expiry && !expiresAt) ||
    (expiresAt && Date.parse(expiresAt) <= Math.max(Date.now(), sendAt ? Date.parse(sendAt) : 0))) redirect(`${path}?error=invalid`)

  const draft = {
    p_actor: actor.userId, p_title: title, p_body: body, p_send_at: sendAt, p_expires_at: expiresAt,
    ...(customerPushEnabled() && text(form, 'push') === 'on' ? { p_push_requested: true } : {}),
  }
  const { data: id, error } = audience === 'group'
    ? await supabaseService.rpc('gridex_create_customer_message_group', { ...draft, p_recipient_numbers: groupNumbers })
    : await supabaseService.rpc('gridex_create_customer_message', {
      ...draft, p_audience: audience, p_recipient_number: recipient || null, p_target_type: entityType || null, p_target_reference: reference || null,
    })
  if (error || typeof id !== 'string' || !uuid.test(id)) redirect(`${path}?error=${error?.code === '22023' ? 'recipient' : 'storage'}`)
  revalidatePath(path)
  redirect(`${path}?draft=${id}`)
}

async function loadForPublication(form: FormData) {
  const actor = await requireAdminAccess()
  const id = text(form, 'id')
  if (!actor.userId || !uuid.test(id)) redirect(`${path}?error=unavailable`)
  if (!canManageCustomerMessages(actor, 'customer_messages.publish_one') && !canManageCustomerMessages(actor, 'customer_messages.publish_bulk')) {
    throw new Error('Behörighet saknas.')
  }
  const { data, error } = await supabaseService.from('web_customer_messages').select('audience').eq('id', id).maybeSingle<{ audience: string }>()
  if (error || !data || !isCustomerMessageAudience(data.audience)) redirect(`${path}?error=storage`)
  if (!canManageCustomerMessages(actor, customerMessagePublishPermission(data.audience))) {
    throw new Error('Behörighet saknas.')
  }
  return { id, actor: actor.userId }
}

export async function publishCustomerMessage(form: FormData) {
  const { id, actor } = await loadForPublication(form)
  if (!customerMessagesEnabled()) redirect(`${path}?draft=${id}&error=unavailable`)
  const revision = text(form, 'revision'), count = text(form, 'recipient_count')
  if (!/^[1-9]\d{0,8}$/.test(revision) || !/^[1-9]\d{0,8}$/.test(count)) redirect(`${path}?draft=${id}&error=invalid`)
  const { data, error } = await supabaseService.rpc('gridex_publish_customer_message', {
    p_id: id, p_actor: actor, p_revision: Number(revision), p_recipient_count: Number(count),
  })
  if (error || data !== true) redirect(`${path}?draft=${id}&error=${error ? 'storage' : 'conflict'}`)
  revalidatePath(path)
  redirect(`${path}?draft=${id}&status=scheduled`)
}

export async function withdrawCustomerMessage(form: FormData) {
  const actor = await requireAdminAccess()
  if (!actor.userId || !canManageCustomerMessages(actor, 'customer_messages.withdraw')) throw new Error('Behörighet saknas.')
  const id = text(form, 'id')
  if (!uuid.test(id)) redirect(`${path}?error=invalid`)
  const { data, error } = await supabaseService.rpc('gridex_withdraw_customer_message', { p_id: id, p_actor: actor.userId })
  if (error || data !== true) redirect(`${path}?draft=${id}&error=storage`)
  revalidatePath(path)
  redirect(`${path}?draft=${id}&status=withdrawn`)
}

export async function retryCustomerMessagePush(form: FormData) {
  const { id, actor } = await loadForPublication(form)
  const channel = customerPushChannel()
  if (!customerMessagesEnabled() || !customerPushEnabled() || !channel) redirect(`${path}?draft=${id}&error=unavailable`)
  const { data, error } = await supabaseService.rpc('gridex_queue_push_capacity_retry', { p_message: id, p_channel: channel, p_actor: actor })
  if (error || typeof data !== 'number') redirect(`${path}?draft=${id}&error=storage`)
  revalidatePath(path)
  redirect(`${path}?draft=${id}&status=${data > 0 ? 'push_requeued' : 'push_waiting'}`)
}

export async function reviewCustomerNotification(form: FormData) {
  const actor = await requireAdminAccess()
  if (!actor.userId || !actor.roles.includes('super_admin')) throw new Error('Behörighet saknas.')
  const id = text(form, 'notification'), reference = text(form, 'external_reference'), attempt = text(form, 'attempt')
  if (!uuid.test(id) || !/^\d{1,9}$/.test(attempt) || !reference || reference.length > 240) {
    redirect(`${path}?review=stale#notification-review`)
  }
  const { data, error } = await supabaseService.rpc('gridex_review_customer_notification', {
    p_notification: id, p_previous_attempt: Number(attempt), p_external_reference: reference, p_actor: actor.userId,
  })
  const outcome = !error && typeof data === 'string' && ['confirmed', 'still_ambiguous', 'unverified_source', 'stale'].includes(data)
    ? data : 'unavailable'
  revalidatePath(path)
  redirect(`${path}?review=${outcome}#notification-review`)
}
