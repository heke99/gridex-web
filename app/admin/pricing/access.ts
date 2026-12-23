import type { AdminContext } from '@/lib/admin/getAdminContext'
import { requireAdminActionAccess } from '@/lib/admin/guards'

export const pricingRead = { anyOf: ['pricing.read', 'pricing.write', 'pricing.publish', 'pricing.publish_prod'] }
export const contractsRead = { anyOf: ['contracts.read', 'contracts.write'] }
export const spotRead = { anyOf: ['spot.read', 'spot.write', 'spot.publish', 'pricing.write'] }
export const portfolioRead = { anyOf: ['portfolio.read', 'portfolio.write', 'pricing.write'] }
export const postalRead = { anyOf: ['pricing.read', 'pricing.write'] }

export function productionPricing() {
  return process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production'
}

export function canPublishPricing(ctx: Pick<AdminContext, 'roles' | 'permissions'>) {
  if (ctx.permissions.includes('pricing.publish_prod')) return true
  return ctx.permissions.includes('pricing.publish') &&
    (!productionPricing() || ctx.roles.includes('admin') || ctx.roles.includes('super_admin'))
}

export async function requirePricingPublisher() {
  const ctx = await requireAdminActionAccess({ anyOf: ['pricing.publish', 'pricing.publish_prod'] })
  if (!canPublishPricing(ctx)) throw new Error('Publicering i produktion kräver särskild behörighet.')
  return ctx
}
