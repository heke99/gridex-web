import { canOperate } from '@/lib/admin/operationsAccess'
import { requireOperationsPage } from '@/lib/admin/operationsPage'
import CisActionButton from '@/components/admin/CisActionButton'
import PortalOutboxReplayButton from '@/components/admin/PortalOutboxReplayButton'
import { checkOpsIntegrationReadiness } from '@/lib/ops/readiness'
import { checkOpsCustomerPortalReadiness } from '@/lib/ops/portalReadiness'
import { fetchOpsPublicContractDiagnostics } from '@/lib/ops/client'
import { getGridexConfigurationStatus } from '@/lib/ops/config'
import { supabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'

type SyncJob = {
  id: string
  provider_key: string | null
  entity_type: string
  direction: string
  status: string
  last_error: string | null
  created_at: string
}


type PortalOutboxRow = {
  id: string
  operation_type: string
  status: string
  attempt_count: number
  max_attempts: number
  last_error_code: string | null
  next_attempt_at: string | null
  provider_retry_not_before: string | null
  created_at: string
  updated_at: string
}

type CisAction = {
  id: string
  action_type: string
  status: string
  provider_key: string
  attempts: number
  last_error: string | null
  created_at: string
  signup_order_id: string | null
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  return new Date(value).toLocaleString('sv-SE', {
    timeZone: 'Europe/Stockholm',
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

export default async function AdminIntegrationsPage() {
  const ctx = await requireOperationsPage('integrations')
  const gridexConfiguration = getGridexConfigurationStatus()

  const queueCheckedAt = new Date().toISOString()
  const [jobsRes, cisRes, outboxRes, jobFailures, cisFailures, outboxFailures,
    outboxOpen, oldestRunnable, opsReadiness, portalReadiness, publicContractDiagnostics, missingPortal] = await Promise.all([
    ctx.supabase
      .from('integration_sync_jobs')
      .select('id,provider_key,entity_type,direction,status,last_error,created_at')
      .order('created_at', { ascending: false })
      .limit(20)
      .returns<SyncJob[]>(),
    ctx.supabase
      .from('cis_sync_actions')
      .select('id,action_type,status,provider_key,attempts,last_error,created_at,signup_order_id')
      .order('created_at', { ascending: false })
      .limit(20)
      .returns<CisAction[]>(),
    supabaseService
      .from('customer_portal_write_outbox')
      .select('id,operation_type,status,attempt_count,max_attempts,last_error_code,next_attempt_at,provider_retry_not_before,created_at,updated_at')
      .order('created_at', { ascending: false })
      .limit(30)
      .returns<PortalOutboxRow[]>(),
    ctx.supabase.from('integration_sync_jobs').select('id', { head: true, count: 'exact' }).in('status', ['failed', 'dead_letter']),
    ctx.supabase.from('cis_sync_actions').select('id', { head: true, count: 'exact' }).in('status', ['failed', 'dead_letter']),
    supabaseService.from('customer_portal_write_outbox').select('id', { head: true, count: 'exact' }).in('status', ['failed', 'dead_letter']),
    supabaseService.from('customer_portal_write_outbox').select('id', { head: true, count: 'exact' }).in('status', ['pending', 'processing', 'failed']),
    supabaseService.from('customer_portal_write_outbox').select('next_attempt_at')
      .in('status', ['pending', 'failed']).lte('next_attempt_at', queueCheckedAt).order('next_attempt_at').limit(1)
      .maybeSingle<{ next_attempt_at: string }>(),
    checkOpsIntegrationReadiness(),
    checkOpsCustomerPortalReadiness(),
    fetchOpsPublicContractDiagnostics()
      .then((data) => ({ data, error: null as string | null }))
      .catch(() => ({
        data: null,
        error: 'Uppdatera sidan för att försöka igen.',
      })),
    supabaseService.from('checkout_missing_portal_jobs').select('submission_attempt_id', { head: true, count: 'exact' }),
  ])

  const jobs = jobsRes.data ?? []
  const cisActions = cisRes.data ?? []
  const portalOutbox = outboxRes.data ?? []
  const failureCounts = [jobFailures, cisFailures, outboxFailures].map(result => result.error ? null : result.count)
  const failures = failureCounts.every(count => count !== null) ? failureCounts.reduce((sum, count) => (sum ?? 0) + (count ?? 0), 0) : 'Otillgängligt'
  const canReplay = canOperate(ctx,'replay')
  const canSync = canOperate(ctx,'sync')
  const canSend = canOperate(ctx,'signature')
  const deployment = process.env.VERCEL_ENV === 'production' ? 'Produktion' : process.env.VERCEL_ENV === 'preview' ? 'Förhandsvisning' :
    process.env.NODE_ENV === 'development' ? 'Lokal utveckling' : 'Miljö ej angiven'

  return (
    <div className="min-w-0 space-y-8 [overflow-wrap:anywhere]">
      <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-2xl font-semibold">Integrationer</h1>
        <p className="mt-2 text-sm text-white/60">
          Status för CIS, fakturaimport, elprisimport och webhooks. Här ser du
          köade jobb, fel och actions som kan skickas om eller avbrytas.
        </p>
      </div>

      {missingPortal.error || missingPortal.count == null ? (
        <p role="alert" className="text-sm text-amber-200">Det gick inte att kontrollera om signerade avtal saknar koppling till Mina sidor.</p>
      ) : missingPortal.count > 0 ? (
        <section role="alert" className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4">
          <h2 className="font-semibold">Signerade avtal utan köad koppling till Mina sidor ({missingPortal.count})</h2>
          <p>Kontrollera ansökningarna och kundernas identitet innan någon koppling görs. Avtalen är redan signerade.</p>
        </section>
      ) : null}

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Kpi label="Sync-jobb i listan" value={jobsRes.error ? 'Otillgängligt' : jobs.length} />
        <Kpi
          label="CIS-actions i listan"
          value={cisRes.error ? 'Otillgängligt' : cisActions.length}
        />
        <Kpi
          label="Fel/dead-letter"
          value={failures ?? 'Otillgängligt'}
        />
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h2 className="text-lg font-semibold">Miljö och lägen</h2>
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {[
            ['SUPABASE_SERVICE_ROLE_KEY', Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)],
            ['GRIDEX_API_KEY', gridexConfiguration.apiKeyConfigured],
            ['CRON_SECRET', Boolean(process.env.CRON_SECRET)],
            ['WEBHOOK_RETRY_CRON_SECRET', Boolean(process.env.WEBHOOK_RETRY_CRON_SECRET || process.env.CRON_SECRET)],
            ['GRIDEX_WEBHOOK_PROJECTIONS_READY', process.env.GRIDEX_WEBHOOK_PROJECTIONS_READY === 'true'],
            ['GRIDEX_DATABASE_MIGRATIONS_READY', process.env.GRIDEX_DATABASE_MIGRATIONS_READY === 'true'],
            ['CIS_API_BASE_URL', Boolean(process.env.CIS_API_BASE_URL)],
            ['CIS_API_KEY', Boolean(process.env.CIS_API_KEY)],
            ['CIS_SANDBOX_MODE', process.env.CIS_SANDBOX_MODE !== 'false'],
            ['PII_ENCRYPTION_KEY', Boolean(process.env.PII_ENCRYPTION_KEY)],
            ['PII_HASH_PEPPER', Boolean(process.env.PII_HASH_PEPPER)],
          ].map(([name, ok]) => (
            <div
              key={String(name)}
              className="flex items-center justify-between rounded-2xl border border-white/10 bg-black/30 p-4"
            >
              <code className="text-xs text-white/70">{name}</code>
              <span
                className={`rounded-full border px-2 py-1 text-[11px] ${
                  ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                }`}
              >
                {ok ? 'ok' : 'saknas'}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-lg font-semibold">Gridex API-readiness</h2>
            <p className="mt-1 text-sm text-white/60">{opsReadiness.message}</p>
          </div>
          <span className={`w-fit rounded-full border px-3 py-1 text-xs ${opsReadiness.ready ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>
            {opsReadiness.fullApiCompatibilityReady ? 'full_api_ready' : opsReadiness.ready ? 'checkout_ready_only' : opsReadiness.code}
          </span>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {Object.entries(opsReadiness.checks).map(([name, item]) => (
            <div
              key={name}
              className={`rounded-2xl border p-3 ${item.ready ? 'border-emerald-500/25 bg-emerald-500/10' : item.severity === 'warning' ? 'border-amber-500/25 bg-amber-500/10' : 'border-rose-500/25 bg-rose-500/10'}`}
            >
              <div className="flex items-start justify-between gap-3">
                <code className="text-[11px] text-white/75">{name}</code>
                <span className={`text-[11px] ${item.ready ? 'text-emerald-300' : item.severity === 'warning' ? 'text-amber-300' : 'text-rose-300'}`}>
                  {item.ready ? 'klar' : item.severity}
                </span>
              </div>
              <p className="mt-2 text-xs text-white/60">{item.message}</p>
              {!item.ready ? <code className="mt-2 block text-[10px] text-white/45">{item.code}</code> : null}
            </div>
          ))}
        </div>
        {opsReadiness.upstreamContractGaps.length > 0 ? (
          <div className="mt-5 rounded-2xl border border-rose-500/25 bg-rose-500/10 p-4">
            <div className="text-sm font-semibold text-rose-200">Blockerande OPS-kontraktsluckor</div>
            <ul className="mt-2 space-y-1 text-xs text-rose-100/80">
              {opsReadiness.upstreamContractGaps.map((gap) => <li key={gap}><code>{gap}</code></li>)}
            </ul>
          </div>
        ) : null}
        <div className="mt-5 grid gap-2 md:grid-cols-2">
          {opsReadiness.scopes.map((scope) => (
            <div key={scope.scope} className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2">
              <code className="text-[11px] text-white/70">{scope.scope}</code>
              <span className={`text-[11px] ${scope.status === 'missing' ? 'text-rose-300' : scope.status === 'verified' || scope.status === 'alternative_verified' ? 'text-emerald-300' : 'text-amber-300'}`}>{scope.status}</span>
            </div>
          ))}
        </div>
        <div className="mt-5 space-y-2">
          {opsReadiness.probes.map((probe) => (
            <div key={probe.name} className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs">
              <span className="text-white/65">{probe.name}</span>
              <span className={probe.ok ? 'text-emerald-300' : 'text-rose-300'}>
                {probe.ok ? `verifierad (${probe.status ?? 200})` : `fel (${probe.status ?? 'n/a'}${probe.code ? `, ${probe.code}` : ''})`}
              </span>
            </div>
          ))}
        </div>
        <div className={`mt-5 rounded-2xl border p-4 ${opsReadiness.webhook.ready ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-rose-500/30 bg-rose-500/10'}`}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold">OPS-webhooks för portalstatus</div>
              <p className="mt-1 text-xs text-white/60">
                När mottagning är aktiverad krävs en signeringshemlighet utan konflikt mellan hemlighetsalias. Tenant verifieras av API-nyckeln och signerade event.
              </p>
            </div>
            <span className={opsReadiness.webhook.ready ? 'text-emerald-300' : 'text-rose-300'}>
              {opsReadiness.webhook.ready ? 'redo' : 'blockerad'}
            </span>
          </div>
          <div className="mt-3 grid gap-2 text-xs md:grid-cols-4">
            <span>Aktiv: {opsReadiness.webhook.enabled ? 'ja' : 'nej'}</span>
            <span>Secret: {opsReadiness.webhook.signingSecretConfigured ? 'ja' : 'nej'}</span>
            <span>Konflikt: {opsReadiness.webhook.secretConflict ? 'ja' : 'nej'}</span>
            <span>Retry-cron: {opsReadiness.webhook.retryWorkerConfigured ? 'ja' : 'nej'}</span>
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Mina sidor-readiness</h2>
            <p className="mt-1 text-sm text-white/60">{portalReadiness.message}</p>
          </div>
          <span className={portalReadiness.ready ? 'text-emerald-300' : 'text-rose-300'}>
            {portalReadiness.ready ? 'redo' : 'blockerad'}
          </span>
        </div>
        <div className="mt-4 grid gap-2 md:grid-cols-2">
          {portalReadiness.scopes.map((scope) => (
            <div key={scope.scope} className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2">
              <code className="text-[11px] text-white/70">{scope.scope}</code>
              <span className={scope.status === 'missing' ? 'text-rose-300' : scope.status === 'verified' || scope.status === 'alternative_verified' ? 'text-emerald-300' : 'text-amber-300'}>{scope.status}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 space-y-2">
          {portalReadiness.probes.map((probe) => (
            <div key={probe.name} className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs">
              <span className="text-white/65">{probe.name}</span>
              <span className={probe.ok ? 'text-emerald-300' : 'text-rose-300'}>
                {probe.ok ? `verifierad (${probe.status ?? 200})` : `fel (${probe.status ?? 'n/a'}${probe.code ? `, ${probe.code}` : ''})`}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h2 className="text-lg font-semibold">Kundsupport</h2>
        <p className="mt-1 text-sm text-white/60">Supportens behörigheter verifieras separat. Ett supportfel blockerar inte kundens avtal och fakturor.</p>
        <p className={portalReadiness.support.ready ? 'mt-3 text-emerald-300' : 'mt-3 text-rose-300'}>{portalReadiness.support.ready ? 'redo' : 'blockerad eller inte verifierad'}</p>
        {portalReadiness.support.probes.map((probe) => <p key={probe.name} className="mt-2 text-xs text-white/70">{probe.name}: {probe.ok ? 'verifierad' : 'fel'} ({probe.status ?? 'n/a'}{probe.code ? `, ${probe.code}` : ''})</p>)}
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <div>
          <h2 className="text-lg font-semibold">Publiceringsdiagnostik för avtal</h2>
          <p className="mt-1 text-sm text-white/60">
            Hämtas server-side från OPS canonical diagnostics-endpoint och visas endast för behörig admin.
          </p>
        </div>
        {publicContractDiagnostics.error ? (
          <div className="mt-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            Diagnostiken kunde inte hämtas: {publicContractDiagnostics.error}
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {(publicContractDiagnostics.data?.items ?? []).map((item, index) => (
              <div key={item.offer_reference ?? `${item.name ?? 'offer'}-${index}`} className="rounded-2xl border border-white/10 bg-black/30 p-4">
                <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                  <div>
                    <div className="font-medium">{item.name ?? 'Avtal utan namn'}</div>
                    <code className="mt-1 block text-[11px] text-white/45">{item.offer_reference ?? 'saknar offer_reference'}</code>
                  </div>
                  <span className={`w-fit rounded-full border px-3 py-1 text-xs ${item.visible === true ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : item.visible === false ? 'border-rose-500/30 bg-rose-500/10 text-rose-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-200'}`}>
                    {item.visible === true ? 'synligt' : item.visible === false ? 'blockerat' : 'okänd status'}
                  </span>
                </div>
                {item.blockers.length > 0 ? (
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-rose-100/80">
                    {item.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
                  </ul>
                ) : (
                  <div className="mt-3 text-sm text-white/50">Inga blockers rapporterade.</div>
                )}
              </div>
            ))}
            {(publicContractDiagnostics.data?.items.length ?? 0) === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-5 text-sm text-white/55">
                OPS returnerade ingen avtalsdiagnostik.
              </div>
            ) : null}
          </div>
        )}
      </section>


      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <div>
          <h2 className="text-lg font-semibold">Kundportalens skrivkö</h2>
          <p className="mt-1 text-sm text-white/60">{deployment} · {formatDate(queueCheckedAt)}</p>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Kpi label="Pågående och väntande" value={outboxOpen.error ? 'Otillgängligt' : outboxOpen.count ?? 'Otillgängligt'} />
          <Kpi label="Fel och spärrade" value={outboxFailures.error ? 'Otillgängligt' : outboxFailures.count ?? 'Otillgängligt'} />
          <Kpi label="Äldsta körbara sedan" value={oldestRunnable.error ? 'Otillgängligt' : oldestRunnable.data ? formatDate(oldestRunnable.data.next_attempt_at) : 'Ingen körbar post'} />
        </div>
        <div className="mt-4 space-y-3">
          {portalOutbox.map((item) => (
            <div key={item.id} className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-black/30 p-4 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="font-medium">{item.operation_type}</div>
                <div className="mt-1 text-xs text-white/50">
                  {formatDate(item.created_at)} • {item.status} • försök {item.attempt_count}/{item.max_attempts}
                </div>
                {item.last_error_code ? (
                  <div className="mt-2 text-xs text-rose-200">{item.last_error_code}</div>
                ) : null}
                {item.status === 'failed' && item.next_attempt_at && <div className="mt-1 text-xs text-white/50">Nästa försök {formatDate(item.next_attempt_at)}</div>}
                {item.provider_retry_not_before && Date.parse(item.provider_retry_not_before) > Date.parse(queueCheckedAt) && (
                  <div className="mt-1 text-xs text-amber-100">{item.provider_retry_not_before.startsWith('9999')
                    ? 'OPS har angett en väntetid som behöver granskas.'
                    : `OPS väntetid gäller till ${formatDate(item.provider_retry_not_before)}`}</div>
                )}
              </div>
              {canReplay && ['failed', 'dead_letter'].includes(item.status) &&
                <PortalOutboxReplayButton key={`${item.id}-${item.updated_at}-${item.attempt_count}`} outboxId={item.id} updatedAt={item.updated_at} />}
            </div>
          ))}
          {outboxRes.error && <p role="alert" className="text-sm text-amber-200">Skrivkön kunde inte hämtas.</p>}
          {!outboxRes.error && portalOutbox.length === 0 && <p className="text-sm text-white/70">Inga köade kundportalåtgärder.</p>}
        </div>
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h2 className="text-lg font-semibold">CIS-actions</h2>
        <div className="mt-4 space-y-3">
          {cisActions.map((action) => (
            <div
              key={action.id}
              className="rounded-2xl border border-white/10 bg-black/30 p-4"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <div className="font-medium">{action.action_type}</div>
                  <div className="mt-1 text-xs text-white/50">
                    {action.provider_key} • {formatDate(action.created_at)} • försök {action.attempts}
                  </div>
                  {action.last_error ? (
                    <div className="mt-2 text-xs text-rose-200">{action.last_error}</div>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-white/70">
                    {action.status}
                  </span>
                  {canSync && ['failed', 'dead_letter'].includes(action.status) && <CisActionButton actionId={action.id} operation="retry" label="Köa om" />}
                  {canSend && action.signup_order_id && <CisActionButton actionId={action.id} operation="resend_signature" label="Köa nytt signeringsmejl" />}
                  {canSync && ['queued', 'failed', 'dead_letter'].includes(action.status) && <CisActionButton actionId={action.id} operation="cancel" label="Avbryt" />}
                </div>
              </div>
            </div>
          ))}

          {cisRes.error && <p role="alert" className="text-sm text-amber-200">CIS-åtgärderna kunde inte hämtas.</p>}
          {!cisRes.error && cisActions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-5 text-sm text-white/55">
              Inga CIS-actions ännu.
            </div>
          ) : null}
        </div>
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h2 className="text-lg font-semibold">Senaste synkroniseringar</h2>
        <div className="mt-4 space-y-3">
          {jobsRes.error && <p role="alert" className="text-sm text-amber-200">Synkroniseringarna kunde inte hämtas.</p>}
          {!jobsRes.error && !jobs.length && <p className="text-sm text-white/70">Inga synkroniseringar hittades.</p>}
          {jobs.map((job) => (
            <div
              key={job.id}
              className="grid gap-2 rounded-2xl border border-white/10 bg-black/30 p-4 text-sm md:grid-cols-5"
            >
              <div>{formatDate(job.created_at)}</div>
              <div>{job.provider_key ?? '—'}</div>
              <div>{job.entity_type}</div>
              <div>{job.direction} / {job.status}</div>
              <div className="truncate text-white/50">{job.last_error ?? '—'}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function Kpi({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-3xl border border-white/10 bg-black/30 p-5">
      <div className="text-xs uppercase tracking-[0.18em] text-white/45">
        {label}
      </div>
      <div className="mt-3 text-3xl font-semibold">{value}</div>
    </div>
  )
}
