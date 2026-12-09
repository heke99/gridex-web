import { withMobileFeature } from './configRuntime';
import { supportCase, supportMessages } from './customerDetails';
import { authenticateMobile, mobileIdentity } from './customerRuntime';
import { supportWriteHandler } from './supportWrites';
import { createOpsCustomerSupportCase, sendOpsCustomerSupportMessage } from '@/lib/ops/client/customerSupport';
import { fetchOpsCustomerResource } from '@/lib/ops/client';
import { invoiceDetail } from './customerDetails';
export function supportMutation(reference?: string) {
  return withMobileFeature('support', supportWriteHandler({ enabled: () => process.env.GRIDEX_MOBILE_API_ENABLED === 'true', authenticate: authenticateMobile,
    submit: async (subject, token, input, key) => {
      const identity = await mobileIdentity(subject, token);
      if (reference) {
        const result = await sendOpsCustomerSupportMessage(identity, reference, { message: input.message }, key);
        const [message] = supportMessages([result.data]);
        if (message.author !== 'customer' || message.kind !== 'message') throw new Error('Invalid reply receipt');
        return { accepted: true, caseReference: reference, message };
      }
      const invoice = input.invoiceReference ? invoiceDetail(await fetchOpsCustomerResource(identity, 'invoices', input.invoiceReference), input.invoiceReference, []) : null;
      const message = invoice ? `Fakturareferens ${invoice.reference}\n\n${input.message}` : input.message;
      const result = await createOpsCustomerSupportCase(identity, { title: input.title!, message,
        ...(input.category ? { category: input.category } : {}),
      }, key);
      return { accepted: true, supportCase: supportCase(result.data) };
    },
  }, !reference));
}
