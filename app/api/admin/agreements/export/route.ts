import { agreementExportAccess } from '@/lib/admin/serviceAreas'
import { NextResponse } from 'next/server'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { logPermissionAudit } from '@/lib/auth/audit'
import { CSV_COLUMNS, readAgreementExport, type ExportRow } from '@/lib/admin/agreementReader'
import { AGREEMENT_EXPORT_LIMIT } from '@/lib/admin/agreementExport'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function csvEscape(value: string | null): string {
  return `"${(value ?? '').replace(/"/g, '""')}"`
}

function csvResponse(rows: ExportRow[], truncated: boolean): NextResponse {
  const lines = [CSV_COLUMNS.join(','), ...rows.map(row => CSV_COLUMNS.map(key => csvEscape(row[key])).join(','))]
  return new NextResponse(`${lines.join('\n')}\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="agreements.csv"',
      'Cache-Control': 'no-store',
      'X-Export-Row-Limit': String(AGREEMENT_EXPORT_LIMIT),
      'X-Export-Truncated': String(truncated),
    },
  })
}

export async function GET() {
  let ctx: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try {
    ctx = await requireAdminActionAccess(agreementExportAccess)
  } catch (error) {
    console.error('[admin.agreements.export] denied', error)
    return NextResponse.json({ error: 'Behörighet saknas.' }, { status: 403 })
  }

  try {
    const { rows, truncated } = await readAgreementExport(ctx)
    await logPermissionAudit({
      actorId: ctx.userId,
      action: 'agreements.export_csv',
      metadata: { rows: rows.length, truncated, source: 'gridex_web_admin' },
    }).catch((error) => {
      console.error('[admin.agreements.export] audit failed', error)
    })

    return csvResponse(rows, truncated)
  } catch (error) {
    console.error('[admin.agreements.export] query failed', error)
    return NextResponse.json(
      { error: 'Kunde inte exportera avtal.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
