import { CustomerPortalAccessError, getOpsPortalIdentityForUser, getPortalSession } from '@/lib/customerPortal/service'
import { createOpsConsumptionHandler } from '@/lib/mobile/opsConsumption'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export const GET = createOpsConsumptionHandler({
  authenticateRequest: async (_request, signal) => {
    try {
      const { supabase, user } = await getPortalSession(signal)
      return await getOpsPortalIdentityForUser(supabase, user)
    } catch (error) {
      if (error instanceof CustomerPortalAccessError) return null
      throw error
    }
  },
})
