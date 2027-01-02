'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { CustomerPortalAccessError, getOpsPortalIdentityForUser, getPortalInvoiceDetail, getPortalSession, getVerifiedContractContext } from '@/lib/customerPortal/service'
import { customerTermination, previewTermination, createOpsCustomerSupportCase, sendOpsCustomerSupportMessage, validSupportReference } from '@/lib/ops/client/customerSupport'
import { isOpsError } from '@/lib/ops/errors'
import { checkRateLimit } from '@/lib/security/rateLimit'
import { isSupportCategory } from '@/packages/mobile-foundation/src/supportCategories'

function pick(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function requestId(formData: FormData): string {
  const value = pick(formData, 'client_request_id')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('Vi kunde inte skicka ärendet just nu. Försök igen.')
  }
  return value
}

class SupportFormError extends Error {}

async function createSupportTicket(formData: FormData) {
  const session = await getPortalSession()
  const { supabase, user } = session
  const formAccount = pick(formData, 'form_account')
  if (formAccount && formAccount !== user.id) throw new SupportFormError('Ditt kundkonto har ändrats. Öppna formuläret på nytt.')
  const rate = await checkRateLimit(`support-ticket:${user.id}`, { limit: 10, windowMs: 15 * 60 * 1000 })
  if (!rate.allowed) throw new SupportFormError('För många ärenden på kort tid. Vänta en stund och försök igen.')

  const action = pick(formData, 'termination_action')
  if (action && (action !== 'confirm' && action !== 'review' || !formAccount)) throw new SupportFormError('Kontrollera uppsägningen.')
  const title = pick(formData, 'subject')
  const message = pick(formData, 'description')
  const invoiceReference = pick(formData, 'invoice_reference')
  const contractReference = pick(formData, 'contract_reference')
  const category = contractReference ? 'contract' : invoiceReference ? 'invoice' : pick(formData, 'category') || 'general'
  if ((!action && (!title || !message)) || title.length > 180 || message.length > (contractReference ? 7400 : invoiceReference ? 7700 : 8000) || !isSupportCategory(category)) throw new SupportFormError('Kontrollera ämne, kategori och beskrivning.')
  if (invoiceReference && !/^[A-Za-z0-9_-]{1,240}$/.test(invoiceReference)) throw new SupportFormError('Ogiltig fakturareferens.')
  if (contractReference && (invoiceReference || pick(formData, 'confirm_contract') !== 'yes')) throw new SupportFormError('Bekräfta vilket avtal ärendet gäller.')
  const intentId = requestId(formData)
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  const invoice = invoiceReference ? await getPortalInvoiceDetail(invoiceReference) : null
  const contract = contractReference ? await getVerifiedContractContext(contractReference, session) : null
  const siteReference = contract?.site?.site_reference
  if (contractReference && (!siteReference || siteReference !== pick(formData, 'facility_reference') || !/^[A-Za-z0-9_-]{1,240}$/.test(siteReference))) {
    throw new SupportFormError('Avtalet och anläggningen kunde inte verifieras. Öppna ärendet från Mina avtal igen.')
  }
  if (action) {
    if (!siteReference || contract?.contract.lifecycle === 'ended' || invoiceReference) throw new SupportFormError('Öppna ett aktivt avtal.')
    const end = pick(formData, 'expected_end_date')
    if (action === 'confirm' && !/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new SupportFormError('Hämta ett nytt slutdatum.')
    const receipt = await customerTermination(identity, contractReference, siteReference,
      action === 'confirm' ? {action,expected_end_date:end} : {action:'review'}, 'notice-submit:' + intentId)
    revalidatePath('/dashboard/support')
    revalidatePath('/dashboard/contracts')
    if (receipt.status === 'case') return '/dashboard/support?case=' + receipt.case_reference + '#' + receipt.case_reference
    if (receipt.status !== 'confirmed') throw new SupportFormError('Villkoren har ändrats. Läs in sidan igen.')
    return '/dashboard/support?' + new URLSearchParams({request:'termination', contract:contractReference})
  }
  if (siteReference && title === 'Begäran om uppsägning av elavtal') {
    const prior = await previewTermination(identity, contractReference, siteReference, 'notice-check:' + intentId)
    if (prior.status === 'case') return '/dashboard/support?case=' + prior.case_reference + '#' + prior.case_reference
    if (prior.status !== 'legacy') throw new SupportFormError('Öppna avtalet på nytt för att bekräfta uppsägningen.')
  }
  const context = siteReference ? `Avtalsreferens ${contractReference}\nAnläggningsreferens ${siteReference}\n\n` : invoice ? `Fakturareferens ${invoice.reference}\n\n` : ''
  const result = await createOpsCustomerSupportCase(identity, { title, message: context + message, category }, `portal-support-create:${user.id}:${intentId}`)
  const reference = result?.data?.case_reference
  if (!validSupportReference(reference)) throw new Error('Bekräftelsen från kundservice saknar ärendereferens.')

  revalidatePath('/dashboard/support')
  revalidatePath('/dashboard')
  if (siteReference && title === 'Begäran om uppsägning av elavtal') return '/dashboard/support?case=' + reference + '#' + reference
  return `/dashboard/support?${new URLSearchParams({ status: 'created', case: reference })}#${reference}`
}

export async function createSupportTicketAction(formData: FormData) {
  redirect(await createSupportTicket(formData))
}

export async function submitSupportTicket(formData: FormData): Promise<{ ok: true; href: string } | { ok: false; error: string; retrySame: boolean }> {
  try {
    return { ok: true, href: await createSupportTicket(formData) }
  } catch (error) {
    if (error instanceof SupportFormError) return { ok: false, error: error.message, retrySame: false }
    if (error instanceof CustomerPortalAccessError) return { ok: false, error: 'Logga in igen i en annan flik och försök skicka på nytt här.', retrySame: true }
    if (isOpsError(error) && error.code === 'termination_date_changed') return {ok:false, error:'Slutdatumet har ändrats. Läs in sidan igen och bekräfta det nya datumet.', retrySame:false}
    if (isOpsError(error) && error.status === 409) return { ok: false, error: 'Ärendet behöver kontrolleras. Se dina tidigare ärenden innan du skickar ett nytt.', retrySame: true }
    return { ok: false, error: 'Vi kunde inte bekräfta att ärendet skickades. Försök skicka samma ärende igen.', retrySame: true }
  }
}

export async function addSupportMessageAction(formData: FormData) {
  const { supabase, user } = await getPortalSession()
  const rate = await checkRateLimit(`support-reply:${user.id}`, { limit: 20, windowMs: 15 * 60 * 1000 })
  if (!rate.allowed) throw new Error('För många meddelanden på kort tid. Vänta en stund och försök igen.')

  const reference = pick(formData, 'ticket_id')
  const message = pick(formData, 'body')
  if (!reference || !message) throw new Error('Skriv ett meddelande innan du skickar.')
  const intentId = requestId(formData)
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  // OPS checks customer ownership and closed-case state in the canonical write.
  await sendOpsCustomerSupportMessage(identity, reference, { message }, `portal-support-reply:${user.id}:${intentId}`)

  revalidatePath('/dashboard/support')
  revalidatePath('/dashboard')
  const returnQuery = new URLSearchParams({ status: 'message-sent', case: reference })
  const cursor = pick(formData, 'cursor')
  if (cursor) returnQuery.set('cursor', cursor)
  redirect(`/dashboard/support?${returnQuery}#${reference}`)
}
