// app/admin/settlements/page.tsx
import { requireOperationsPage } from '@/lib/admin/operationsPage'

export const dynamic = 'force-dynamic'

export default async function AdminSettlementsPage() {
  await requireOperationsPage('settlements')

  return (
    <div className="space-y-8">
      <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-2xl font-semibold">Avräkning</h1>
        <p className="mt-2 text-sm text-white/60">
          Avräkningen är ännu inte ansluten. Här finns inga avräkningsrapporter att hämta.
        </p>
      </div>
    </div>
  )
}