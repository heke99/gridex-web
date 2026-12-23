import { canAccessByRule } from '@/lib/admin/guards'
import { agreementAccess } from '@/lib/admin/serviceAreas'
import { NextRequest, NextResponse } from 'next/server'
import { requireAdminServer } from '@/lib/auth/requireAdminServer'
import { getAdminContext } from '@/lib/admin/getAdminContext'
import { readAgreementPdf } from '@/lib/admin/agreementReader'

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const actor = await requireAdminServer().catch(() => null)
  if (!actor) return NextResponse.json({ error: 'Behörighet saknas.' }, { status: 403, headers })
  try {
    const ctx = await getAdminContext()
    if (ctx.userId !== actor.id || !ctx.permissions.includes('admin.access') || !canAccessByRule(ctx, agreementAccess)) {
      return NextResponse.json({ error: 'Behörighet saknas.' }, { status: 403, headers })
    }
    const { id } = await context.params
    const pdf = await readAgreementPdf(ctx, id)
    if (!pdf) return NextResponse.json({ error: 'Avtalsfilen hittades inte.' }, { status: 404, headers })
    return new NextResponse(pdf, {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="elavtal-${id}.pdf"`,
      },
    })
  } catch {
    return NextResponse.json({ error: 'Avtalsfilen kunde inte hämtas.' }, { status: 500, headers })
  }
}
