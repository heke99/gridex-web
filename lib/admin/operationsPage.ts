import { redirect } from 'next/navigation'
import { requireAdminPageAccess } from './guards'
import { canOperate, type OperationsArea } from './operationsAccess'

export async function requireOperationsPage(area: OperationsArea) {
  const ctx = await requireAdminPageAccess()
  if (!canOperate(ctx,area)) redirect('/admin')
  return ctx
}
