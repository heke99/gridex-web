import { portalCustomerReferences } from '@/lib/customerPortal/identityReferences'
import { customerContactFields, object, type ContactField, type CustomerContactChange } from '@/lib/customerPortal/writeValidation'
import { fetchOpsCustomerResource, type OpsPortalIdentity } from '@/lib/ops/client'
import { OpsError } from '@/lib/ops/errors'
import { scopedSupabaseService } from '@/lib/supabase/service'

type ContactValues = Partial<Record<ContactField, string | null>>
type LocalProfile = ContactValues & {
  updated_at: string
  customer_number: string | null
  external_customer_id: string | null
  contract_customer_ref: string | null
}

function profileIdentityConflict(): OpsError {
  return new OpsError('Kundprofilens koppling matchar inte den sparade åtgärden.', 409, {
    code: 'profile_projection_identity_conflict', retryable: false,
  })
}

function scopedProfile(payload: unknown, identity: OpsPortalIdentity) {
  const data = object(payload)?.data
  const entry = Array.isArray(data) ? data.length === 1 ? object(data[0]) : null : object(data)
  const profile = object(entry?.profile) ?? entry
  if (!profile) throw new Error('Den kanoniska kundprofilen saknas.')

  const references = [
    [identity.customerNumber, profile.customer_number],
    [identity.externalCustomerId, profile.external_customer_id],
    [identity.userId, profile.auth_user_id],
    [identity.userId, profile.customer_portal_user_id],
  ]
  if (references.some(([local, remote]) => local != null && remote != null && local !== remote)) throw profileIdentityConflict()
  if (!references.some(([local, remote]) => typeof local === 'string' && local === remote)) {
    throw new Error('Den kanoniska kundprofilen saknar en verifierbar kundreferens.')
  }
  return profile
}

export async function repairCustomerProfileProjection(input: {
  identity: OpsPortalIdentity
  fields: unknown
  expected?: CustomerContactChange
  signal?: AbortSignal
}): Promise<void> {
  const fields = customerContactFields.filter(field => Array.isArray(input.fields) && input.fields.includes(field))
  if (!Array.isArray(input.fields) || fields.length === 0 || fields.length !== input.fields.length) {
    throw new OpsError('Ogiltigt underlag för profilsynk.', 400, { code: 'profile_projection_invalid', retryable: false })
  }
  const signal = input.signal ?? AbortSignal.timeout(8_000)
  const supabase = scopedSupabaseService(signal)
  const { data: local, error } = await supabase.from('customer_profiles')
    .select('updated_at,customer_number,external_customer_id,contract_customer_ref,first_name,last_name,phone,language_code')
    .eq('user_id', input.identity.userId).maybeSingle<LocalProfile>()
  if (error || !local?.updated_at) throw new Error('Den lokala kundprofilen kunde inte läsas.')

  const binding = portalCustomerReferences(local)
  if ((input.identity.customerNumber && input.identity.customerNumber !== binding.customerNumber) ||
    (input.identity.externalCustomerId && input.identity.externalCustomerId !== binding.externalCustomerId)) throw profileIdentityConflict()
  if (!input.identity.customerNumber && !input.identity.externalCustomerId && (binding.customerNumber || binding.externalCustomerId)) {
    throw profileIdentityConflict()
  }

  const identity = { userId: input.identity.userId, ...binding }
  const payload = await fetchOpsCustomerResource(identity, 'me', undefined, undefined, signal)
  const profile = scopedProfile(payload, identity)
  const patch: ContactValues = {}
  for (const field of fields) {
    const value = profile[field]
    if (typeof value !== 'string' && (value !== null || field === 'language_code')) {
      throw new Error('Den kanoniska profilen saknar ett begärt kontaktfält.')
    }
    // The source may have normalized the input, or its read view has yet to
    // catch up. The durable job rereads the current state after the first write.
    if (input.expected?.[field] !== undefined && value !== input.expected[field]) {
      throw new Error('Ändringen inväntar återläsning från kundsystemet.')
    }
    if (local[field] !== value) patch[field] = value
  }
  if (!Object.keys(patch).length) return

  // A failed compare-and-swap leaves the newer local row intact. A retry
  // performs a fresh, tenant-scoped read before making another attempt.
  const write = await supabase.from('customer_profiles').update(patch)
    .eq('user_id', identity.userId).eq('updated_at', local.updated_at)
    .select('user_id').maybeSingle()
  if (write.error || !write.data) throw new Error('Kundprofilens lokala version kunde inte uppdateras.')
}
