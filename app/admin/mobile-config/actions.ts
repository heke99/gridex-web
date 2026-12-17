'use server'

import { revalidatePath, revalidateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { canManageMobileConfig, type mobileConfigPermissions } from '@/lib/admin/mobileConfigAccess'
import { requireAdminAccess } from '@/lib/admin/guards'
import { MOBILE_CONFIG_COLUMNS, MOBILE_CONFIG_TAG, mobileConfigFromRow, type MobileConfigRow } from '@/lib/mobile/configRuntime'
import { mobileFeatures, parseMobileConfig, type MobileConfig } from '@/packages/mobile-foundation/src/mobileConfig'
import { mobileChannels, mobilePlatforms } from '@/packages/mobile-foundation/src/mobileVersion'
import { publishableMobileVersionPolicies } from '@/lib/mobile/releaseManifest'
import { supabaseService } from '@/lib/supabase/service'

async function authorize(action: typeof mobileConfigPermissions[number]) {
  const context = await requireAdminAccess()
  if (!context.userId || !canManageMobileConfig(context, action)) throw new Error('Behörighet saknas.')
  return context.userId
}

const adminPath = '/admin/mobile-config'
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim()
const revision = (value: string) => /^\d{1,15}$/.test(value) ? Number(value) : null

function versionField(value: string) {
  if (!value) return null
  const [version, build, extra] = value.split('/').map(part => part.trim())
  return extra === undefined ? { version, build } : undefined
}

async function saveDraft(config: MobileConfig, actor: string, reason: string, restoredFrom: number | null) {
  const { data, error } = await supabaseService.from('web_mobile_config_revisions').insert({
    base_revision: config.revision, effective_at: config.effectiveAt, expires_at: config.expiresAt,
    document: { chargingPaused: config.chargingPaused === true, banner: config.banner, features: config.features, versionPolicies: config.versionPolicies ?? [] }, reason, created_by: actor, restored_from: restoredFrom,
  }).select('id').single<{ id: string }>()
  if (error || !data) redirect(`${adminPath}?error=storage`)
  revalidatePath(adminPath)
  redirect(`${adminPath}?draft=${encodeURIComponent(data.id)}`)
}

export async function saveMobileConfigDraft(form: FormData) {
  const actor = await authorize('mobile_config.write')
  const reason = text(form, 'reason')
  const message = text(form, 'banner')
  const versionPolicies = mobilePlatforms.flatMap(platform => mobileChannels.map(channel => ({ platform, channel,
    minimum: versionField(text(form, `${platform}_${channel}_minimum`)),
    recommended: versionField(text(form, `${platform}_${channel}_recommended`)),
  }))).filter(policy => policy.minimum !== null || policy.recommended !== null)
  const config = parseMobileConfig({ schemaVersion: 1, revision: revision(text(form, 'base_revision')),
    effectiveAt: text(form, 'effective_at') || new Date().toISOString(), expiresAt: text(form, 'expires_at') || null,
    chargingPaused: text(form, 'charging_mode') !== 'normal',
    features: Object.fromEntries(mobileFeatures.map(feature => [feature, text(form, feature)])),
    banner: message ? { message, link: text(form, 'banner_link') || null, expiresAt: text(form, 'banner_expires_at') || null } : null, versionPolicies,
  })
  if (!config || !reason || reason.length > 300 || (config.expiresAt && Date.parse(config.expiresAt) <= Date.now())) redirect(`${adminPath}?error=invalid`)
  return saveDraft(config, actor, reason, null)
}

export async function restoreMobileConfigDraft(form: FormData) {
  const actor = await authorize('mobile_config.restore')
  const source = revision(text(form, 'source_revision'))
  const head = revision(text(form, 'base_revision'))
  const reason = text(form, 'reason')
  if (source === null || head === null || !reason || reason.length > 300) redirect(`${adminPath}?error=invalid`)
  const { data, error } = await supabaseService.from('web_mobile_config_revisions').select(MOBILE_CONFIG_COLUMNS).eq('revision', source).maybeSingle<MobileConfigRow>()
  if (error || !data) redirect(`${adminPath}?error=storage`)
  const previous = mobileConfigFromRow(data)
  const now = new Date()
  const banner = previous.banner && (!previous.banner.expiresAt || Date.parse(previous.banner.expiresAt) > now.getTime()) ? previous.banner : null
  return saveDraft({ ...previous, revision: head, effectiveAt: now.toISOString(), expiresAt: null, banner }, actor, reason, source)
}

export async function publishMobileConfigDraft(form: FormData) {
  const actor = await authorize('mobile_config.publish')
  const draft = text(form, 'draft_id')
  const expected = revision(text(form, 'base_revision'))
  if (!/^[\da-f-]{36}$/i.test(draft) || expected === null) redirect(`${adminPath}?error=invalid`)
  const { data: row, error: loadError } = await supabaseService.from('web_mobile_config_revisions')
    .select(MOBILE_CONFIG_COLUMNS).eq('id', draft).maybeSingle<MobileConfigRow>()
  if (loadError || !row) redirect(`${adminPath}?error=storage`)
  const config = mobileConfigFromRow(row)
  if (row.revision === null && !publishableMobileVersionPolicies(config.versionPolicies ?? [], Date.parse(config.effectiveAt))) {
    redirect(`${adminPath}?draft=${encodeURIComponent(draft)}&error=release`)
  }
  const { error } = await supabaseService.rpc('gridex_publish_web_mobile_config', { p_draft_id: draft, p_expected_revision: expected, p_actor: actor })
  if (error) redirect(`${adminPath}?error=${error.code === '40001' ? 'conflict' : 'storage'}`)
  revalidateTag(MOBILE_CONFIG_TAG, { expire: 0 })
  revalidatePath(adminPath)
  redirect(`${adminPath}?status=published`)
}
