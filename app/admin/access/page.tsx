import { requireOperationsPage } from '@/lib/admin/operationsPage'

export const dynamic = 'force-dynamic'

type AdminUserRow = {
  user_id: string
  role: string
  is_active?: boolean | null
  created_at?: string
}

export default async function AdminAccessPage() {
  const ctx = await requireOperationsPage('access')
  const supabase = ctx.supabase

  // Read-only visning
  const { data, error } = await supabase
    .from('admin_users')
    .select('user_id, role, is_active, created_at')
    .order('created_at', { ascending: false })

  const rows = (data || []) as AdminUserRow[]

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-xl font-semibold">Administratörer</h1>
        <p className="mt-2 text-sm leading-6 text-white/70">
          Här visas registrerade administratörer och deras status.
        </p>
      </div>

      <div className="rounded-3xl border border-white/10 bg-black/30 p-6">
        {error && (
          <div className="rounded-2xl border border-white/10 bg-black/40 p-3 text-xs text-rose-200">
            Administratörerna kunde inte hämtas. Försök igen.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-white/60">
              <tr>
                <th className="py-2 pr-4">Konto-id</th>
                <th className="py-2 pr-4">Roll</th>
                <th className="py-2 pr-4">Aktiv</th>
                <th className="py-2 pr-4">Skapad</th>
              </tr>
            </thead>
            <tbody className="text-white/85">
              {rows.map((r) => (
                <tr key={r.user_id} className="border-t border-white/10">
                  <td className="py-3 pr-4 font-mono text-xs text-white/70">{r.user_id}</td>
                  <td className="py-3 pr-4">{r.role}</td>
                  <td className="py-3 pr-4">{r.is_active == null ? '—' : r.is_active ? 'Ja' : 'Nej'}</td>
                  <td className="py-3 pr-4">{r.created_at ? new Date(r.created_at).toLocaleString('sv-SE') : '—'}</td>
                </tr>
              ))}
              {!error && rows.length === 0 && (
                <tr>
                  <td className="py-4 text-sm text-white/60" colSpan={4}>
                    Inga administratörer hittades.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}