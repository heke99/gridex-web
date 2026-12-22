import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireAdminAccess } from '@/lib/admin/guards'
import { canManageMobileConfig, mobileConfigPermissions } from '@/lib/admin/mobileConfigAccess'
import { MOBILE_CONFIG_COLUMNS, activeMobileConfig, mobileConfigFromRow, type MobileConfigRow } from '@/lib/mobile/configRuntime'
import { verifiedMobileReleases } from '@/lib/mobile/releaseManifest'
import { mobileFeatureModes, mobileFeatures, type MobileConfig, type MobileFeature, type MobileFeatureMode } from '@/packages/mobile-foundation/src/mobileConfig'
import { mobileChannels, mobilePlatforms, type MobileVersion } from '@/packages/mobile-foundation/src/mobileVersion'
import { supabaseService } from '@/lib/supabase/service'
import { publishMobileConfigDraft, restoreMobileConfigDraft, saveMobileConfigDraft } from './actions'

export const dynamic = 'force-dynamic'

const labels: Record<MobileFeature, string> = {
  contracts: 'Avtal', sites: 'Anläggningar', consumption: 'Förbrukning', invoices: 'Fakturor',
  support: 'Support', inbox: 'Meddelanden', documents: 'Dokument', profile: 'Profil',
}
const modeLabels: Record<MobileFeatureMode, string> = { available: 'Öppen', maintenance: 'Underhåll', disabled: 'Pausad' }
const errors: Record<string, string> = {
  invalid: 'Kontrollera tider, meddelande, versionsnivåer och skäl.',
  conflict: 'En annan revision publicerades efter förhandsgranskningen. Läs aktuell revision och skapa ett nytt utkast.',
  storage: 'Konfigurationen kunde inte sparas eller hämtas. Försök igen.',
  release: 'En versionsnivå saknar ett tillgängligt bygge verifierat av releasekedjan. Utkastet är sparat.',
}
const panel = 'space-y-4 rounded-3xl border border-white/10 bg-white/5 p-5'
const input = 'mt-1 block w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2'
const button = 'rounded-xl bg-cyan-300 px-4 py-2 font-semibold text-black'
const platformLabels = { ios: 'iOS', android: 'Android' }
const channelLabels = { store: 'Appbutik', preview: 'Provkanal' }
const versionText = (version: MobileVersion | null | undefined) => version ? `${version.version}/${version.build}` : ''

function formatTime(value: string) {
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(value))
}

function ReleaseEvidence() {
  const releases = verifiedMobileReleases().sort((left, right) => (right.ota?.verifiedAt ?? right.availableAt) - (left.ota?.verifiedAt ?? left.availableAt))
  const modeLabels = { rollout: 'Utrullning', republished: 'Tidigare paket återpublicerat', embedded_rollback: 'Återgång till inbyggt paket' }
  return <section className={panel}>
    <h2 className="text-lg font-semibold">Verifierade appbyggen och uppdateringar</h2>
    {releases.length ? <ul className="space-y-3">{releases.map(release => <li className="rounded-xl border border-white/10 p-3"
      key={`${release.platform}-${release.channel}-${release.applicationId}-${release.version}-${release.build}`}>
      <h3 className="font-medium">{platformLabels[release.platform]} · {channelLabels[release.channel]} · {versionText(release)}</h3>
      <p className="text-sm text-white/75">Signerad utgåva tillgänglig {formatTime(new Date(release.availableAt).toISOString())}</p>
      {release.ota && <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt>Signerad uppdateringsstatus</dt><dd>{modeLabels[release.ota.mode]} · {release.ota.rolloutPercent} %</dd></div>
        <div><dt>Verifierad av releasekedjan</dt><dd>{formatTime(new Date(release.ota.verifiedAt).toISOString())}</dd></div>
        <div><dt>Runtime-fingeravtryck</dt><dd className="break-all">{release.ota.runtimeFingerprint}</dd></div>
        {release.ota.updateGroup && <div><dt>Uppdateringsgrupp</dt><dd className="break-all">{release.ota.updateGroup}</dd></div>}
      </dl>}
    </li>)}</ul> : <p>Det finns inget giltigt signerat releaseunderlag för miljön.</p>}
  </section>
}

function Preview({ config }: { config: MobileConfig }) {
  return <>
    <p>Mobil laddning · {config.chargingPaused ? 'Pausad för alla versioner' : 'Styrs av godkända appversioner och serverinställningar'}</p>
    {config.banner && <div role="status" className="rounded-xl bg-amber-300/10 p-4 text-amber-100">
      <p>{config.banner.message}</p>
      {config.banner.link && <p className="mt-1 text-sm">Knapp till {config.banner.link === 'support' ? 'kundservice' : 'Mina sidor'}</p>}
      {config.banner.expiresAt && <p className="mt-1 text-sm">Visas till {formatTime(config.banner.expiresAt)}</p>}
    </div>}
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      {mobileFeatures.map(feature => <div key={feature}><dt className="text-white/60">{labels[feature]}</dt><dd>{modeLabels[config.features[feature]]}</dd></div>)}
    </dl>
    {!!config.versionPolicies?.length && <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {config.versionPolicies.map(policy => <div key={`${policy.platform}-${policy.channel}`}>
        <dt>{platformLabels[policy.platform]} · {channelLabels[policy.channel]}</dt>
        <dd>Lägsta {versionText(policy.minimum) || 'saknas'} · Rekommenderad {versionText(policy.recommended) || 'saknas'}</dd>
      </div>)}
    </dl>}
  </>
}

export default async function MobileConfigAdminPage({ searchParams }: { searchParams: Promise<{ draft?: string; status?: string; error?: string }> }) {
  const context = await requireAdminAccess()
  if (!mobileConfigPermissions.some(permission => canManageMobileConfig(context, permission))) redirect('/admin')
  const params = await searchParams
  const renderedAt = new Date().getTime()
  const selectedDraft = typeof params.draft === 'string' && /^[\da-f-]{36}$/i.test(params.draft) ? params.draft : null
  const results = await Promise.allSettled([
    activeMobileConfig(),
    supabaseService.from('web_mobile_config_revisions').select(MOBILE_CONFIG_COLUMNS).not('revision', 'is', null)
      .order('revision', { ascending: false }).limit(20).returns<MobileConfigRow[]>(),
    selectedDraft ? supabaseService.from('web_mobile_config_revisions').select(MOBILE_CONFIG_COLUMNS).eq('id', selectedDraft).maybeSingle<MobileConfigRow>() : null,
  ] as const)
  const [activeResult, historyResult, draftResult] = results
  if (historyResult.status !== 'fulfilled' || historyResult.value.error) return <div className="space-y-5"><section className={panel}>
    <h1 className="text-2xl font-semibold">App och meddelanden</h1>
    <p role="status">Revisionshistoriken kan inte hämtas just nu.</p>
  </section><ReleaseEvidence /></div>
  const history = historyResult.value.data ?? []
  const active = activeResult.status === 'fulfilled' ? activeResult.value : null
  const newest = history[0]
  const latest = newest ? mobileConfigFromRow(newest) : active
  const head = newest?.revision ?? 0
  const expired = Boolean(newest?.expires_at && Date.parse(newest.expires_at) <= renderedAt)
  const draft = draftResult.status === 'fulfilled' && !draftResult.value?.error ? draftResult.value?.data : null
  const preview = draft ? mobileConfigFromRow(draft) : null

  return <div className="space-y-5">
    <h1 className="text-2xl font-semibold">App och meddelanden</h1>
    <Link href="/admin/customer-messages" className="inline-block text-cyan-200 underline">Kundutskick</Link>
    {params.status === 'published' && <p role="status">Revisionen är publicerad och tas i bruk vid angiven tid.</p>}
    {typeof params.error === 'string' && Object.hasOwn(errors, params.error) && <p role="alert" className="text-amber-100">{errors[params.error]}</p>}
    {process.env.GRIDEX_MOBILE_CONFIG_ENABLED !== 'true' && <p role="status">Appen använder grundkonfigurationen tills serverstyrning aktiveras för den här miljön.</p>}
    <section className={panel}>
      <h2 className="text-lg font-semibold">Aktiv konfiguration {active && !expired && `· revision ${active.revision}`}</h2>
      {expired && <p role="status" className="text-sm text-amber-100">Revision {head} har gått ut. Appen använder den senaste revision som fortfarande gäller, annars grundkonfigurationen. En pausad laddning förblir pausad. Publicera en ny revision om något annat ska gälla.</p>}
      {active ? <Preview config={active} /> : <p role="status">Den aktiva konfigurationen är tillfälligt otillgänglig.</p>}
    </section>
    <ReleaseEvidence />
    {preview && draft && <section className={panel}>
      <h2 className="text-lg font-semibold">Förhandsgranska {draft.revision ? `revision ${draft.revision}` : 'utkast'}</h2>
      <p>Från {formatTime(preview.effectiveAt)}{preview.expiresAt ? ` till ${formatTime(preview.expiresAt)}` : ''}</p>
      <p className="text-sm text-white/70">{draft.reason}</p>
      <Preview config={preview} />
      {draft.revision === null && canManageMobileConfig(context, 'mobile_config.publish') && <form action={publishMobileConfigDraft}>
        <input type="hidden" name="draft_id" value={draft.id} />
        <input type="hidden" name="base_revision" value={draft.base_revision} />
        <button className={button} disabled={head !== draft.base_revision}>Publicera revision</button>
        {head !== draft.base_revision && <p role="status" className="mt-2 text-sm text-amber-100">Utkastet utgår från en äldre revision.</p>}
      </form>}
    </section>}
    {selectedDraft && !draft && <p role="status">Utkastet kunde inte hämtas.</p>}
    {latest && canManageMobileConfig(context, 'mobile_config.write') && <form action={saveMobileConfigDraft} className={panel}>
      <h2 className="text-lg font-semibold">Skapa utkast</h2>
      <input type="hidden" name="base_revision" value={head} />
      <div className="grid gap-3 sm:grid-cols-2">
        {mobileFeatures.map(feature => <label key={feature}>{labels[feature]}
          <select className={input} name={feature} defaultValue={latest.features[feature]}>
            {mobileFeatureModes.map(mode => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}
          </select>
        </label>)}
      </div>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Versionsnivåer</legend>
        <p className="text-sm text-white/60">Ange version och byggnummer som 1.2.3/45. Tomma fält utelämnar versionsnivån.</p>
        {mobilePlatforms.flatMap(platform => mobileChannels.map(channel => {
          const policy = latest.versionPolicies?.find(item => item.platform === platform && item.channel === channel)
          const level = `${platform}_${channel}`
          return <div key={level} className="grid gap-3 sm:grid-cols-2" role="group" aria-label={`${platformLabels[platform]} · ${channelLabels[channel]}`}>
            <label>{platformLabels[platform]} · {channelLabels[channel]} · Lägsta
              <input className={input} name={`${level}_minimum`} defaultValue={versionText(policy?.minimum)} maxLength={70} />
            </label>
            <label>{platformLabels[platform]} · {channelLabels[channel]} · Rekommenderad
              <input className={input} name={`${level}_recommended`} defaultValue={versionText(policy?.recommended)} maxLength={70} />
            </label>
          </div>
        }))}
      </fieldset>
      <label className="block">Laddning i appen
        <select className={input} name="charging_mode" defaultValue={latest.chargingPaused ? 'paused' : 'normal'}>
          <option value="paused">Pausa laddvyer och ladd-API i appen</option>
          <option value="normal">Använd serverns befintliga behörigheter</option>
        </select>
      </label>
      <p className="text-sm">Pausen gäller efter publicering. Den stoppar inte pågående fysisk laddning.</p>
      <label className="block">Driftmeddelande<textarea className={input} name="banner" maxLength={300} defaultValue={latest.banner?.message} /></label>
      <label className="block">Länk för driftmeddelande<select className={input} name="banner_link" defaultValue={latest.banner?.link ?? ''}>
        <option value="">Ingen länk</option><option value="support">Kundservice</option><option value="portal">Mina sidor</option>
      </select></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>Ikraftträdande<input className={input} name="effective_at" placeholder="2026-12-10T09:00:00+01:00" /></label>
        <label>Konfigurationen gäller till<input className={input} name="expires_at" aria-describedby="expires-at-help" placeholder="ÅÅÅÅ-MM-DDTHH:mm:ss±HH:mm" /></label>
        <label>Meddelandet visas till<input className={input} name="banner_expires_at" placeholder="ÅÅÅÅ-MM-DDTHH:mm:ss±HH:mm" /></label>
      </div>
      <p id="expires-at-help" className="text-sm text-amber-100">Lämna ”Konfigurationen gäller till” tomt om den ska gälla tills vidare. När sluttiden passerat gäller den senaste revision som fortfarande är giltig, annars grundkonfigurationen där alla elfunktioner är öppna. Underhåll, pausade elfunktioner och versionsnivåer upphör alltså, men en pausad laddning förblir pausad tills en ny revision publiceras.</p>
      <p className="text-sm text-white/60">Ange tidszon i tiderna. Tomt ikraftträdande betyder direkt efter publicering.</p>
      <label className="block">Skäl<input className={input} name="reason" maxLength={300} required /></label>
      <button className={button}>Spara och förhandsgranska</button>
    </form>}
    <section className={panel}>
      <h2 className="text-lg font-semibold">Revisionshistorik</h2>
      {history.length ? <ul className="space-y-3">{history.map(row => <li key={row.id} className="rounded-xl border border-white/10 p-3">
        <Link className="underline" href={`/admin/mobile-config?draft=${row.id}`}>Revision {row.revision}</Link>
        <p className="mt-1 text-sm text-white/70">{row.reason} · {formatTime(row.effective_at)}{row.restored_from ? ` · återställd från ${row.restored_from}` : ''}</p>
      </li>)}</ul> : <p>Inga revisioner har publicerats.</p>}
      {history.length > 0 && canManageMobileConfig(context, 'mobile_config.restore') && <form action={restoreMobileConfigDraft} className="space-y-3">
        <input type="hidden" name="base_revision" value={head} />
        <label className="block">Revision att återställa<select className={input} name="source_revision">
          {history.map(row => <option key={row.id} value={row.revision ?? ''}>{row.revision}</option>)}
        </select></label>
        <label className="block">Skäl<input className={input} name="reason" maxLength={300} required /></label>
        <button className={button}>Förhandsgranska återställning</button>
      </form>}
    </section>
  </div>
}
