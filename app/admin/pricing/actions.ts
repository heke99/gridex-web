//app/admin/pricing/actions.ts
'use server'

import { revalidatePath } from 'next/cache'
import { supabaseService } from '@/lib/supabase/service'
import { productionPricing, requirePricingPublisher } from './access'

type PricingVersionRow = {
  id: string
  contract_id: string
  version_number?: number | null
  valid_from: string
  is_published: boolean
  status?: string | null
}

export async function publishPricingVersion(
  contractId: string,
  versionId: string
) {
  const ctx = await requirePricingPublisher()
  const supabase = ctx.supabase
  const isProd = productionPricing()

  const { data: version, error: versionError } = await supabase
    .from('contract_pricing_versions')
    .select('id,contract_id,version_number,valid_from,is_published,status')
    .eq('id', versionId)
    .maybeSingle<PricingVersionRow>()

  if (versionError) {
    throw new Error(versionError.message)
  }

  if (!version || version.contract_id !== contractId) {
    throw new Error('Invalid version for contract')
  }

  const { error } = await supabaseService.rpc('gridex_publish_pricing_v1', {
    p_contract_id: contractId, p_version_id: versionId, p_actor: ctx.userId, p_reason: isProd ? 'publish_prod' : 'publish',
  })
  if (error) throw new Error(error.message)

  revalidatePath('/admin')
  revalidatePath('/admin/pricing')
  revalidatePath('/')

  revalidatePath('/avtal')
  revalidatePath('/elavtal')
  revalidatePath('/teckna')
  revalidatePath('/teckna-avtal')
  revalidatePath('/kundservice')

  revalidatePath('/elpris')
  revalidatePath('/elpris/se1')
  revalidatePath('/elpris/se2')
  revalidatePath('/elpris/se3')
  revalidatePath('/elpris/se4')
}

export async function unpublishPricingForContract(contractId: string) {
  const ctx = await requirePricingPublisher()

  const { error } = await supabaseService.rpc('gridex_publish_pricing_v1', {
    p_contract_id: contractId, p_version_id: null, p_actor: ctx.userId, p_reason: 'manual unpublish',
  })
  if (error) throw new Error(error.message)

  revalidatePath('/admin')
  revalidatePath('/admin/pricing')
  revalidatePath('/')

  revalidatePath('/avtal')
  revalidatePath('/elavtal')
  revalidatePath('/teckna')
  revalidatePath('/teckna-avtal')
  revalidatePath('/kundservice')

  revalidatePath('/elpris')
  revalidatePath('/elpris/se1')
  revalidatePath('/elpris/se2')
  revalidatePath('/elpris/se3')
  revalidatePath('/elpris/se4')
}