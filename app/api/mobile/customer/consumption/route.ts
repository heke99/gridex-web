import { withMobileFeature } from '@/lib/mobile/configRuntime';
import { createOpsConsumptionHandler } from '@/lib/mobile/opsConsumption';
import { authenticateMobile, mobileIdentity } from '@/lib/mobile/customerRuntime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Only read metering values inside verified customer delivery windows. */
export const GET = withMobileFeature('consumption', createOpsConsumptionHandler({
  enabled: () => process.env.GRIDEX_MOBILE_API_ENABLED === 'true',
  authenticate: async (token, signal) => {
    const subject = await authenticateMobile(token, signal);
    return subject ? mobileIdentity(subject, token, signal) : null;
  },
}));
