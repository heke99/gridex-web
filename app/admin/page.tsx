import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { visibleServiceAreas } from '@/lib/admin/serviceAreas'
import { activeSuperAdmin } from '@/lib/admin/paymentEvents'
import { supabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'

type PriceArea = 'SE1' | 'SE2' | 'SE3' | 'SE4'
const AREAS: PriceArea[] = ['SE1', 'SE2', 'SE3', 'SE4']

type IdRow = { id: string }

type PricingVersionRow = {
  id: string
  valid_from: string
}

type PricingAuditRow = {
  id: string
  action: string
  performed_at: string
}

function fmtInt(v: number | null | undefined) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  return new Intl.NumberFormat('sv-SE').format(v)
}

type CountAwaitable = {
  then: (
    onfulfilled: (value: { count: number | null; error: unknown }) => unknown,
    onrejected?: (reason: unknown) => unknown
  ) => unknown
}

async function safeExactCount(builder: CountAwaitable): Promise<number | null> {
  try {
    const res = await builder
    if (res?.error) return null
    return typeof res.count === 'number' ? res.count : null
  } catch {
    return null
  }
}

function hasAnyPermission(permissions: string[], required: string[]): boolean {
  return required.some((permission) => permissions.includes(permission))
}

function KpiCard({
  label,
  value,
  hint,
  trend,
}: {
  label: string
  value: string
  hint?: string
  trend?: { label: string; tone?: 'good' | 'warn' | 'bad' }
}) {
  const tone = trend?.tone ?? 'good'
  const toneCls =
    tone === 'good'
      ? 'text-emerald-300'
      : tone === 'warn'
      ? 'text-amber-300'
      : 'text-rose-300'

  return (
    <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
      <div className="text-xs text-white/60">{label}</div>
      <div className="mt-2 text-2xl font-semibold tracking-tight">{value}</div>

      {(hint || trend) && (
        <div className="mt-2 flex items-center justify-between gap-3">
          {hint ? (
            <div className="text-[11px] text-white/50">{hint}</div>
          ) : (
            <div />
          )}

          {trend && (
            <div className={['text-[11px]', toneCls].join(' ')}>
              {trend.label}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function QuickAction({
  href,
  title,
  subtitle,
}: {
  href: string
  title: string
  subtitle: string
}) {
  return (
    <Link
      href={href}
      className="group rounded-3xl border border-white/10 bg-white/5 p-5 transition hover:bg-white/10"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="font-semibold text-white/90">{title}</div>
          <div className="mt-1 text-[11px] text-white/55">{subtitle}</div>
        </div>
        <div className="text-white/25 group-hover:text-white/40">→</div>
      </div>
    </Link>
  )
}

export default async function AdminDashboard() {
  const ctx = await requireAdminPageAccess({
    anyOf: ['admin.access', 'support_tickets.manage'],
  })

  const supabase = ctx.supabase
  const permissions = ctx.permissions

  const areas = visibleServiceAreas(permissions,ctx.roles)
  const canAccessCommercial = permissions.includes('admin.access')
  const canManageSupport = hasAnyPermission(permissions, [
    'admin.access',
    'support_tickets.manage',
  ])
  const canAccessPortfolio = hasAnyPermission(permissions, [
    'portfolio.read',
    'portfolio.write',
    'pricing.write',
    'admin.access',
  ])
  const canAccessSpot = hasAnyPermission(permissions, [
    'spot.read',
    'spot.write',
    'spot.publish',
    'pricing.write',
    'admin.access',
  ])

  const customersCountP = canAccessCommercial
    ? activeSuperAdmin(ctx).then(verified => safeExactCount(
        (verified ? supabaseService : supabase)
          .from('user_roles')
          .select('user_id', { count: 'exact', head: true })
          .eq('role', 'customer')
          .or('is_active.is.null,is_active.eq.true')
      )).catch(() => null)
    : Promise.resolve<number | null>(null)

  const contractsTotalP = canAccessCommercial
    ? safeExactCount(
        supabase.from('contract_products').select('id', {
          count: 'exact',
          head: true,
        })
      )
    : Promise.resolve<number | null>(null)

  const contractsActiveP = canAccessCommercial
    ? safeExactCount(
        supabase
          .from('contract_products')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true)
      )
    : Promise.resolve<number | null>(null)

  const publishedAnyP = canAccessCommercial
    ? (async (): Promise<PricingVersionRow | null> => {
        const { data, error } = await supabase
          .from('contract_pricing_versions')
          .select('id,valid_from')
          .eq('is_published', true)
          .order('valid_from', { ascending: false })
          .limit(1)
          .maybeSingle<PricingVersionRow>()

        if (error || !data) return null
        return data
      })()
    : Promise.resolve<PricingVersionRow | null>(null)

  const auditLatestP = canAccessCommercial
    ? (async (): Promise<PricingAuditRow | null> => {
        const { data, error } = await supabase
          .from('pricing_version_audit')
          .select('id,action,performed_at')
          .order('performed_at', { ascending: false })
          .limit(1)
          .maybeSingle<PricingAuditRow>()

        if (error || !data) return null
        return data
      })()
    : Promise.resolve<PricingAuditRow | null>(null)

  const spotCoverageP = canAccessCommercial
    ? (async () => {
        const { data: activeSpot, error } = await supabase
          .from('contract_products')
          .select('id')
          .eq('contract_type', 'spot_hourly')
          .eq('is_active', true)

        if (error || !activeSpot) return null
        const spotIds = (activeSpot ?? []).map((row: IdRow) => row.id)
        const expected = spotIds.length * AREAS.length

        if (!spotIds.length) return { expected: 0, actual: 0 }

        const { count, error: countError } = await supabase
          .from('gridex_spot_area_settings')
          .select('contract_id', { count: 'exact', head: true })
          .in('contract_id', spotIds)

        return countError || count === null ? null : { expected, actual: count }
      })()
    : Promise.resolve<{ expected: number; actual: number } | null>(null)

  const portfolioCoverageP = canAccessCommercial
    ? (async () => {
        const { data: activePortfolio, error } = await supabase
          .from('contract_products')
          .select('id')
          .in('contract_type', ['portfolio_managed', 'fixed'])
          .eq('is_active', true)

        if (error || !activePortfolio) return null
        const ids = (activePortfolio ?? []).map((row: IdRow) => row.id)
        const expected = ids.length * AREAS.length

        if (!ids.length) return { expected: 0, actual: 0 }

        const { count, error: countError } = await supabase
          .from('gridex_portfolio_area_pricing')
          .select('contract_id', { count: 'exact', head: true })
          .in('contract_id', ids)

        return countError || count === null ? null : { expected, actual: count }
      })()
    : Promise.resolve<{ expected: number; actual: number } | null>(null)

  const supportOpenP = canManageSupport
    ? safeExactCount(
        supabase
          .from('customer_support_tickets')
          .select('id', { count: 'exact', head: true })
          .in('status', ['open', 'waiting_on_customer', 'waiting_on_internal'])
      )
    : Promise.resolve<number | null>(null)

  const supportResolvedP = canManageSupport
    ? safeExactCount(
        supabase
          .from('customer_support_tickets')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'resolved')
      )
    : Promise.resolve<number | null>(null)

  const supportUnassignedP = canManageSupport
    ? safeExactCount(
        supabase
          .from('customer_support_tickets')
          .select('id', { count: 'exact', head: true })
          .is('assigned_user_id', null)
          .in('status', ['open', 'waiting_on_customer', 'waiting_on_internal'])
      )
    : Promise.resolve<number | null>(null)

  const [
    customersCount,
    contractsTotal,
    contractsActive,
    publishedAny,
    latestAudit,
    spotCoverage,
    portfolioCoverage,
    supportOpen,
    supportResolved,
    supportUnassigned,
  ] = await Promise.all([
    customersCountP,
    contractsTotalP,
    contractsActiveP,
    publishedAnyP,
    auditLatestP,
    spotCoverageP,
    portfolioCoverageP,
    supportOpenP,
    supportResolvedP,
    supportUnassignedP,
  ])

  const publishStatus = publishedAny
    ? `Prisversion giltig från ${new Date(publishedAny.valid_from).toLocaleDateString('sv-SE', {timeZone:'Europe/Stockholm'})}`
    : 'Ingen prispublicering bekräftad'

  const publishTrend = publishedAny
    ? { label: 'OK', tone: 'good' as const }
    : { label: 'Ej bekräftad', tone: 'warn' as const }

  return (
    <div className="space-y-8">
      <section className="rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-cyan-300">Gridex Admin</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">Översikt</h1>
          </div>
          {canAccessCommercial && (
            <Link href="/admin/customers" prefetch={false}
              className="inline-flex min-h-11 items-center rounded-xl bg-cyan-300 px-4 font-medium text-black hover:bg-cyan-200">
              Sök kund
            </Link>
          )}
        </div>
        {areas.length > 0 && (
          <nav aria-label="Tjänster" className="mt-6 grid gap-3 lg:grid-cols-2">
            {areas.map(area => (
              <Link key={area.href} href={area.href} prefetch={false}
                className="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/15 bg-black/40 p-4 hover:border-cyan-300/70 focus-visible:outline-cyan-300">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
                  className="size-10 shrink-0 rounded-xl bg-cyan-300/10 p-2 text-cyan-300">
                  <path d={area.icon} />
                </svg>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block font-semibold">{area.label}</span>
                  <span className="block text-sm text-white/70">{area.subtitle}</span>
                </span>
                <span aria-hidden="true" className="ml-auto text-white/55 group-hover:text-cyan-300">→</span>
              </Link>
            ))}
          </nav>
        )}
        {canAccessCommercial && (
          <p className="mt-5 text-sm text-white/70">
            {publishStatus}
            {latestAudit && <> · Senaste prisändring {new Date(latestAudit.performed_at).toLocaleString('sv-SE', {timeZone:'Europe/Stockholm'})}</>}
          </p>
        )}
      </section>

      <div className="grid gap-4 min-[390px]:grid-cols-2 xl:grid-cols-4">
        {canAccessCommercial ? (
          <>
            <KpiCard label="Kunder" value={fmtInt(customersCount)} hint="Aktiva kundroller" />
            <KpiCard
              label="Avtalsprodukter"
              value={`${fmtInt(contractsActive)} / ${fmtInt(contractsTotal)}`}
              hint="Aktiva / totalt"
            />
            <KpiCard
              label="Publicerade priser"
              value={publishedAny ? 'Ja' : '—'}
              trend={publishTrend}
            />
            <KpiCard
              label="Elområden för spotpris"
              value={
                spotCoverage
                  ? `${fmtInt(spotCoverage.actual)}/${fmtInt(spotCoverage.expected)}`
                  : '—'
              }
              hint="Inställda elområden av förväntat antal"
            />
            <KpiCard
              label="Elområden för portfölj och fastpris"
              value={
                portfolioCoverage
                  ? `${fmtInt(portfolioCoverage.actual)}/${fmtInt(
                      portfolioCoverage.expected
                    )}`
                  : '—'
              }
              hint="Elområden med pris av förväntat antal"
            />
          </>
        ) : null}

        {canManageSupport ? (
          <>
            <KpiCard
              label="Support • öppna"
              value={fmtInt(supportOpen)}
              hint="Öppna + väntar"
              trend={
                supportOpen === null ? undefined : supportOpen > 0
                  ? { label: 'Behöver bevakning', tone: 'warn' }
                  : { label: 'Under kontroll', tone: 'good' }
              }
            />
            <KpiCard
              label="Support • olösta utan handläggare"
              value={fmtInt(supportUnassigned)}
              hint="Ej tilldelade ärenden"
              trend={
                supportUnassigned === null ? undefined : supportUnassigned > 0
                  ? { label: 'Kräver tilldelning', tone: 'bad' }
                  : { label: 'Tilldelade', tone: 'good' }
              }
            />
            <KpiCard
              label="Support • lösta"
              value={fmtInt(supportResolved)}
              hint="Avslutade ärenden"
            />
          </>
        ) : null}
      </div>

      <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Snabbåtgärder</h2>
            <p className="mt-1 text-sm text-white/55">
              Endast moduler som användaren har åtkomst till visas här.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {canAccessCommercial ? (
            <>
              <QuickAction
                href="/admin/contracts"
                title="Hantera avtalsprodukter"
                subtitle="Skapa, sortera och publicera elavtal"
              />
              <QuickAction
                href="/admin/pricing"
                title="Skapa prisversion"
                subtitle="Kopiera, ändra och publicera priser"
              />
              <QuickAction
                href="/admin/calculator"
                title="Förhandsgranska kalkyl"
                subtitle="Kontrollera kundens prisberäkning"
              />
            </>
          ) : null}

          {canAccessSpot ? (
            <QuickAction
              href="/admin/spot-settings"
              title="Spotinställningar"
              subtitle="Ställ in spotpris per elområde"
            />
          ) : null}

          {canAccessPortfolio ? (
            <QuickAction
              href="/admin/portfolio-pricing"
              title="Portfölj & fastpris"
              subtitle="Visa priser för SE1–SE4"
            />
          ) : null}

          {canAccessCommercial ? (
            <QuickAction
              href="/admin/customer-spec"
              title="Kundspecifikation"
              subtitle="Granska kundens prisrad"
            />
          ) : null}

          {canManageSupport ? (
            <QuickAction
              href="/admin/support-tickets"
              title="Supportärenden"
              subtitle="Tilldela, följ upp och besvara ärenden"
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}
