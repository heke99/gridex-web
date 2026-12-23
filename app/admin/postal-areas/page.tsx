import { postalRead } from '@/app/admin/pricing/access'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import PostalAreaForms from './PostalAreaForms'

export default async function AdminPostalAreasPage() {
  const ctx = await requireAdminPageAccess(postalRead)
  const supabase = ctx.supabase

  const { data: recent, error } = await supabase
    .from('gridex_postal_code_price_area')
    .select('postal_code,price_area,source,updated_at')
    .order('updated_at', { ascending: false })
    .limit(50)

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold">Postnummer → Elområde</h1>
        <p className="text-gray-400">
          Registret används när spotprisflödet slår upp ett elområde via postnummer.
        </p>
      </div>

      {ctx.permissions.includes('pricing.write') && <PostalAreaForms />}

      <div className="rounded-xl border border-gray-800 bg-gray-950 p-6">
        <h2 className="font-semibold mb-4">Senast ändrade</h2>
        {error && <p className="text-sm text-amber-200">Registret kunde inte läsas just nu.</p>}
        <div className="space-y-2">
          {(recent ?? []).map((r) => (
            <div key={r.postal_code} className="flex items-center justify-between border border-gray-800 rounded-lg p-3">
              <div className="font-mono">{r.postal_code}</div>
              <div className="text-gray-300">{r.price_area}</div>
              <div className="text-sm text-gray-500">{r.source}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
