'use server'

import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { activeSuperAdmin } from '@/lib/admin/paymentEvents'
import { supabaseService } from '@/lib/supabase/service'
import { asBrand, brandColumns, publicBrand, isAccountId, type BrandRow } from '@/lib/admin/whiteLabel'

const path='/admin/white-label'

function back(message:string,id=''):never {
  redirect(path+'?'+new URLSearchParams({message,...(id?{edit:id}:{})}))
}

export async function saveBrand(form:FormData) {
  const ctx=await requireAdminActionAccess({anyOf:['admin.access']})
  if (!await activeSuperAdmin(ctx)) redirect('/admin')
  const field=(k:string)=>String(form.get(k)??'').trim()
  const id=field('id'),version=Number(field('version')),action=field('action')
  if(id && (!isAccountId(id)||!Number.isSafeInteger(version)||version<1)) back('conflict')
  const audit={updated_by:ctx.userId,updated_at:new Date().toISOString()}
  if(action==='save'){
    const profile=asBrand({host:field('host'),name:field('name'),accent:field('accent'),accountId:field('accountId')||null,
      supportUrl:field('supportUrl'),privacyUrl:field('privacyUrl'),logoUrl:field('logoUrl')})
    if(!profile) back('invalid',id)
    const account=profile.accountId
    const values={host:profile.host,name:profile.name,accent:profile.accent,account_id:account,logo_url:profile.logoUrl,
      support_url:profile.supportUrl,privacy_url:profile.privacyUrl,...audit}
    const result=id ? await supabaseService.from('gridex_charging_brands').update({...values,version:version+1})
      .eq('id',id).eq('published',false).eq('version',version).select('id').maybeSingle()
      : await supabaseService.from('gridex_charging_brands').insert(values).select('id').single()
    if(result.error) back(result.error.code==='23505'?'duplicate':'unavailable',id)
    if(!result.data) back('conflict')
    back('saved',result.data.id)
  }
  if(!id || !['publish','pause'].includes(action)) back('conflict')
  const publish=action==='publish'
  if(publish) {
    const {data:row,error}=await supabaseService.from('gridex_charging_brands').select(brandColumns)
      .eq('id',id).eq('published',false).eq('version',version).maybeSingle<BrandRow>()
    if(error || !row) back('conflict')
    if(!row.account_id || !publicBrand({...row,published:true},row.host) ||
      field('confirmedAccount').toLowerCase()!==row.account_id) back('account',id)
    if(field('verified')!=='yes') back('verify',id)
  }
  const {data,error}=await supabaseService.from('gridex_charging_brands')
    .update({...audit,published:publish,version:version+1})
    .eq('id',id).eq('version',version).eq('published',!publish).select('id').maybeSingle()
  if(error || !data) back('conflict')
  back(publish?'published':'paused',id)
}
