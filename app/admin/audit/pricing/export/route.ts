// app/admin/audit/pricing/export/route.ts
import { NextResponse } from 'next/server'
import { getAdminContext } from '@/lib/admin/getAdminContext'
import { canOperate } from '@/lib/admin/operationsAccess'
import { pricingFilter, pricingHistory } from '../history'

export async function GET(request: Request) {
  const ctx = await getAdminContext()
  if (!ctx.userId || !canOperate(ctx,'audit')) {
    return NextResponse.json({error:'Forbidden'},{status:403})
  }
  const params = new URL(request.url).searchParams
  const filter = pricingFilter(Object.fromEntries([...params.keys()].map(name => [name,
    params.getAll(name).length > 1 ? params.getAll(name) : params.get(name) ?? ''])))
  if (!filter) return NextResponse.json({error:'Ogiltigt filter.'},{status:400})
  const {data,error} = await pricingHistory(ctx.supabase,filter)
  if (error) return NextResponse.json({error:'Prishistoriken kunde inte hämtas.'},{status:500})
  const rows = data ?? []

  const header = [
    'performed_at',
    'action',
    'contract_id',
    'version_id',
    'performed_by',
    'id',
  ]

  const csvRows = rows.map((r) =>
    [
      r.performed_at,
      r.action,
      r.contract_id,
      r.version_id,
      r.performed_by,
      r.id,
    ].join(',')
  )

  const csv = [header.join(','), ...csvRows].join('\n')

  return new NextResponse(csv, {
    headers: {
      'cache-control': 'private, no-store',
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="pricing_audit.csv"`,
    },
  })
}