import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { portfolioRead, spotRead } from '@/app/admin/pricing/access'
import { requireAdminActionAccess, requireAdminPageAccess } from '@/lib/admin/guards'
import { logPermissionAudit } from '@/lib/auth/audit'
import type { AdminContext } from '@/lib/admin/getAdminContext'

const models = {
  spot: {
    read: spotRead, write: 'spot.write', path: '/admin/spot-settings',
    table: 'gridex_spot_area_settings', types: ['spot_hourly'],
    heading: 'Spotprisinställningar', field: 'markup_ore', label: 'Påslag (öre/kWh)',
  },
  portfolio: {
    read: portfolioRead, write: 'portfolio.write', path: '/admin/portfolio-pricing',
    table: 'gridex_portfolio_area_pricing', types: ['portfolio_managed', 'fixed'],
    heading: 'Portfölj och fastpris', field: 'fixed_price_ore', label: 'Fast pris (öre/kWh)',
  },
} as const
const areas = ['SE1', 'SE2', 'SE3', 'SE4']
type Mode = keyof typeof models
type Product = { id: string; name: string; slug: string; contract_type: string }
type Version = { id: string; contract_id: string; version_number: number }
type Price = {
  contract_id: string
  price_area: string
  pricing_version_id: string | null
  updated_at: string | null
  markup_ore?: number | string
  fixed_price_ore?: number | string
  variable_fee_ore: number | string
  monthly_fee_sek: number | string
}
export type PricePageProps = { searchParams?: Promise<{ result?: string }> }

function amount(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).trim().replace(',', '.')
  return /^[+-]?\d+(?:\.\d+)?$/.test(text) && Number.isFinite(Number(text)) ? text : null
}

async function readPrices(db: AdminContext['supabase'], mode: Mode, productId?: string) {
  const model = models[mode]
  let query = db.from('contract_products').select('id,name,slug,contract_type')
    .in('contract_type', model.types).eq('is_active', true)
  if (productId) query = query.eq('id', productId)
  const products = await query.order('name', { ascending: true }).returns<Product[]>()
  if (products.error || !products.data) throw new Error('Produkter saknas')
  const contracts = products.data
  if (!contracts.length) return { contracts, rows: [], versions: [] }
  const prices = await db.from(model.table)
    .select(`contract_id,price_area,pricing_version_id,updated_at,${model.field},variable_fee_ore,monthly_fee_sek`)
    .in('contract_id', contracts.map(c => c.id)).returns<Price[]>()
  if (prices.error || !prices.data) throw new Error('Prisuppgifter saknas')
  const rows = prices.data
  const ids = [...new Set(rows.flatMap(r => r.pricing_version_id ? [r.pricing_version_id] : []))]
  if (!ids.length) return { contracts, rows, versions: [] }
  const versions = await db.from('contract_pricing_versions').select('id,contract_id,version_number')
    .in('id', ids).returns<Version[]>()
  if (versions.error || !versions.data) throw new Error('Prisversioner saknas')
  return { contracts, rows, versions: versions.data }
}

type Prices = Awaited<ReturnType<typeof readPrices>>
function areaPrice(data: Prices, mode: Mode, contractId: string, area: string) {
  const matches = data.rows.filter(row => row.contract_id === contractId && row.price_area === area)
  if (matches.length !== 1) return null
  const row = matches[0]
  const version = data.versions.find(v => v.contract_id === contractId && v.id === row.pricing_version_id)
  if (row.pricing_version_id !== null && !version) return null
  if (row.updated_at !== null && !Number.isFinite(Date.parse(row.updated_at))) return null
  const base = amount(row[models[mode].field])
  const fee = amount(row.variable_fee_ore)
  const monthly = amount(row.monthly_fee_sek)
  if (base === null || fee === null || monthly === null) return null
  return { contractId, area, versionId: row.pricing_version_id, version: version?.version_number ?? null,
    updatedAt: row.updated_at, base, fee, monthly }
}

type Snapshot = NonNullable<ReturnType<typeof areaPrice>>
async function saveArea(mode: Mode, previous: Snapshot, form: FormData) {
  const model = models[mode]
  const { supabase, userId } = await requireAdminActionAccess({ anyOf: [model.write] })
  const { contractId, area, versionId, updatedAt } = previous
  const base = amount(form.get(model.field))
  const fee = amount(form.get('variable_fee_ore'))
  const monthly = amount(form.get('monthly_fee_sek'))
  if (base === null || fee === null || monthly === null) redirect(model.path + '?result=invalid')

  const fresh = await readPrices(supabase, mode, contractId).catch(() => null)
  if (!fresh) redirect(model.path + '?result=failed')
  const current = areaPrice(fresh, mode, contractId, area)
  if (!current || JSON.stringify(current) !== JSON.stringify(previous)) redirect(model.path + '?result=changed')

  // Both the product/area key and the nullable version binding must still match.
  // Never insert a replacement or move another version's row to this product.
  const values = { [model.field]: base, variable_fee_ore: fee, monthly_fee_sek: monthly }
  let update = supabase.from(model.table).update({ ...values, updated_at: new Date().toISOString() })
    .eq('contract_id', contractId).eq('price_area', area)
    .eq(model.field, previous.base).eq('variable_fee_ore', previous.fee).eq('monthly_fee_sek', previous.monthly)
  update = versionId === null ? update.is('pricing_version_id', null) : update.eq('pricing_version_id', versionId)
  update = updatedAt === null ? update.is('updated_at', null) : update.eq('updated_at', updatedAt)
  const result = await update.select('contract_id,price_area,pricing_version_id').maybeSingle()
  if (result.error) redirect(model.path + '?result=failed')
  if (!result.data || result.data.contract_id !== contractId || result.data.price_area !== area ||
      result.data.pricing_version_id !== versionId) redirect(model.path + '?result=changed')

  await logPermissionAudit({
    actorId: userId, action: model.write, metadata: { contractId, pricingVersionId: versionId, areas: [{ price_area: area, ...values }] },
  }).catch(() => null)
  for (const path of ['/admin', model.path, '/admin/pricing', '/admin/calculator', '/admin/customer-spec',
    '/teckna', '/teckna-avtal', '/avtal', '/elavtal']) revalidatePath(path)
  redirect(model.path + '?result=saved')
}

export async function areaPricesPage(mode: Mode, props: PricePageProps) {
  const model = models[mode]
  const ctx = await requireAdminPageAccess(model.read)
  const canWrite = ctx.permissions.includes(model.write)
  const result = (await props.searchParams)?.result
  const data = await readPrices(ctx.supabase, mode).catch(() => null)
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-semibold">{model.heading}</h1>
        <p className="mt-2 text-sm text-gray-300">Lokala priser per elområde. Kundpriserna publiceras i OPS.</p>
        {!canWrite && <p className="mt-2 text-sm text-gray-300">Du har läsbehörighet.</p>}
      </header>
      {!data ? <div role="alert" className="rounded-xl border border-amber-500 p-5">
        Prisuppgifterna kunde inte hämtas. <a className="underline" href={model.path}>Försök igen</a>
      </div> : <>
        {result === 'saved' && <p role="status">Priset har sparats.</p>}
        {result === 'invalid' && <p role="alert">Ange ett giltigt tal i varje fält. Inget har sparats.</p>}
        {result === 'failed' && <p role="alert">Sparandet kunde inte bekräftas. Kontrollera de aktuella värdena.</p>}
        {result === 'changed' && <p role="alert">Priset eller prisversionen har ändrats. Kontrollera de aktuella värdena innan du försöker igen.</p>}
        {!data.contracts.length && <p>Inga aktiva produkter hittades.</p>}
        {data.contracts.map(contract => (
          <section key={contract.id} className="space-y-4 rounded-3xl border border-white/10 bg-gray-950 p-5">
            <h2 className="text-xl font-semibold">{contract.name}</h2>
            <p className="text-sm text-gray-400">{contract.slug}</p>
            {areas.map(area => {
              const price = areaPrice(data, mode, contract.id, area)
              if (!price) return <p key={area} className="text-sm text-amber-200">{area} saknar verifierade prisuppgifter.</p>
              async function save(form: FormData) {
                'use server'
                if (price) await saveArea(mode, price, form)
              }
              return (
                <form key={area + JSON.stringify(price)} action={save} className="space-y-3 rounded-xl border border-white/10 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="font-semibold">{area} · {price.version === null ? 'Utan prisversion' : 'Prisversion ' + price.version}</h3>
                    {canWrite && <button className="min-h-11 rounded-xl bg-cyan-300 px-4 font-semibold text-black">Spara {area}</button>}
                  </div>
                  <div className="grid gap-3 lg:grid-cols-3">
                    {[[model.field, model.label, price.base], ['variable_fee_ore', 'Rörlig avgift (öre/kWh)', price.fee],
                      ['monthly_fee_sek', 'Månadsavgift (kr)', price.monthly]].map(([name, label, value]) => (
                      <label key={name} className="min-w-0 text-sm text-gray-300">{label}
                        <input name={name} required disabled={!canWrite} defaultValue={value.replace('.', ',')} inputMode="decimal"
                          className="mt-1 min-h-11 w-full rounded-lg border border-gray-700 bg-black px-3 text-white" />
                      </label>
                    ))}
                  </div>
                </form>
              )
            })}
          </section>
        ))}
      </>}
    </div>
  )
}
