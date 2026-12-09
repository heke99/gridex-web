import { withMobileFeature } from '@/lib/mobile/configRuntime';
import { createOpsConsumptionHandler } from '@/lib/mobile/opsConsumption';
import { authenticateMobile, mobileIdentity } from '@/lib/mobile/customerRuntime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** OPS currently exposes customer-scoped readings but no authoritative facility delivery
 * windows. Fail closed BEFORE fetching readings; never infer supply rights from move-in,
 * meter installation or an unrelated customer contract. */
export const GET = withMobileFeature('consumption', createOpsConsumptionHandler({
  enabled: () => process.env.GRIDEX_MOBILE_API_ENABLED === 'true',
  authenticate: async (token, signal) => {
    const subject = await authenticateMobile(token, signal);
    return subject ? mobileIdentity(subject, token, signal) : null;
  },
}));
