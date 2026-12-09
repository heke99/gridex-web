import Link from 'next/link'
import SignedPriceEvidence from '@/components/customer/SignedPriceEvidence'
import { getPortalSession, getVerifiedContractContext } from '@/lib/customerPortal/service'
import { scopedSupabaseService } from '@/lib/supabase/service'
import { websitePriceEvidence } from '@/lib/website/priceEvidence'

export const dynamic = 'force-dynamic'

export default async function ContractPriceEvidencePage({ searchParams }: { searchParams: Promise<{ contract?: string | string[] }> }) {
  const reference = (await searchParams).contract
  const session = await getPortalSession()
  const context = typeof reference === 'string' ? await getVerifiedContractContext(reference, session).catch(() => null) : null
  let evidence = null
  let unavailable = false
  if (context) {
    try {
      const db = scopedSupabaseService(AbortSignal.timeout(4_000))
      const submitted = await db.from('website_application_submissions')
        .select('submission_attempt_id,user_id,signature_snapshot_sha256,pricing_quote_snapshot')
        .eq('ops_contract_reference', context.contract.contract_reference).eq('status', 'accepted').limit(2)
      if (submitted.error) throw submitted.error
      const row = submitted.data.length === 1 ? submitted.data[0] : null
      const sourceSignature = context.contract.pricing_snapshot.signature_snapshot_sha256
      if (row && typeof row.signature_snapshot_sha256 === 'string' && /^[a-f0-9]{64}$/i.test(row.signature_snapshot_sha256) &&
          (typeof sourceSignature !== 'string' || sourceSignature.toLowerCase() === row.signature_snapshot_sha256.toLowerCase())) {
        let verifiedOwner = row.user_id === session.user.id
        if (!row.user_id) {
          const onboarding = await db.from('portal_onboarding_jobs').select('id').eq('submission_attempt_id', row.submission_attempt_id)
            .eq('auth_user_id', session.user.id).eq('status', 'completed').maybeSingle()
          if (onboarding.error) throw onboarding.error
          verifiedOwner = Boolean(onboarding.data)
        }
        if (verifiedOwner) evidence = websitePriceEvidence(row.pricing_quote_snapshot)
      }
    } catch {
      unavailable = true
    }
  }
  const contractQuery = context && new URLSearchParams({ contract: context.contract.contract_reference })
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Prisunderlag</h1>
    {evidence ? <SignedPriceEvidence evidence={evidence} /> : <p role="status">
      {unavailable ? 'Prisunderlaget kunde inte hämtas just nu.' : 'Det sparade prisunderlaget kunde inte verifieras för avtalet.'}
    </p>}
    {contractQuery && <Link href={`/dashboard/support?${contractQuery}`} className="block text-cyan-300 underline">Be om hjälp med prisunderlaget</Link>}
    <Link href={contractQuery ? `/dashboard/contracts?${contractQuery}` : '/dashboard/contracts'} className="block text-cyan-300 underline">Till Mina avtal</Link>
  </div>
}
