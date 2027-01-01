import { customerListPage } from '@/lib/customerPortal/invoicePagination'
import { poaPdfResponse } from '@/lib/customerPortal/poaPdfResponse'
import { listPoaArchives, readPoaArchive } from '@/lib/ops/client/poaArchive'
import { authenticateMobile, mobileIdentity } from './customerRuntime'
import { createContractsHandler } from './contractsHandler'
import { withMobileFeature } from './configRuntime'

export function mobileArchiveRoute(reference?: string) {
  return withMobileFeature('documents', createContractsHandler({
    enabled: () => process.env.GRIDEX_MOBILE_API_ENABLED === 'true',
    authenticate: authenticateMobile,
    contracts: async (subject, token, cursor, signal) => {
      const { userId } = await mobileIdentity(subject, token, signal)
      if (reference !== undefined) {
        const pdf = await readPoaArchive({ userId }, reference, { format: 'pdf' }, signal)
        if (pdf.format !== 'pdf') throw new Error('Expected verified PDF')
        return poaPdfResponse(pdf, signal)
      }
      const result = await listPoaArchives({ userId }, { limit: 20, cursor }, signal)
      const items = result.data.map(item => ({
        reference: item.power_of_attorney_reference,
        verification: item.verification_reference,
        status: item.consent_status,
        archiveStatus: item.archive_status,
        contractReference: item.contract_reference ?? null,
        facilityReference: item.facility_reference ?? null,
        scope: item.signed_scopes?.join(', ') ?? null,
        digest: item.archive_status === 'archived_unverified' && item.download_url && item.verification_reference
          ? item.archived_sha256 : null,
      }))
      return { items, page: customerListPage(result, cursor) }
    },
  }, 'archive', reference === undefined))
}
