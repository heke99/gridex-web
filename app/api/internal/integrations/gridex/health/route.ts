import { NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { getAdminContext } from '@/lib/admin/getAdminContext'
import {
  fetchOpsPublicContractDiagnostics,
  getVerifiedOpsIntegrationObservation,
  isOpsError,
} from '@/lib/ops/client'
import { GRIDEX_WEBSITE_API_CONTRACT_VERSION } from '@/lib/ops/contract'
import {
  getGridexConfigurationStatus,
  getGridexDeploymentMetadata,
} from '@/lib/ops/config'
import { loadWebsitePublicContractFeed } from '@/lib/website/publicContractFeed'
import { inspectWebsitePublicContractSnapshotStore } from '@/lib/website/publicContractSnapshotStore'
import { scopedSupabaseService } from '@/lib/supabase/service'
import releaseManifest from '@/docs/openapi/release-manifest.json'
import verificationStatus from '@/docs/openapi/verification-status.json'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Flow = 'overall' | 'integration' | 'catalogue' | 'checkout' | 'diagnostics'
type HealthRow = { flow: Flow; observed_at: string; ready: boolean; successful_at: string | null; failed_at: string | null }

const releaseVerification = {
  synced: Boolean(verificationStatus.live_sync_verified),
  checksum_matches: null,
  verified_at_release: verificationStatus.verified_at,
  release_contract_version: verificationStatus.contract_version,
}

async function recordHealth(deployment: ReturnType<typeof getGridexDeploymentMetadata>, checkedAt: string, flows: Partial<Record<Flow, boolean>>) {
  try {
    const key = createHash('sha256').update(JSON.stringify([process.env.VERCEL_ENV ?? 'local', deployment.deploymentId ?? deployment.commitSha])).digest('hex')
    const db = scopedSupabaseService(AbortSignal.timeout(2_500))
    const { data, error } = await db.rpc('gridex_record_ops_health_observations', { p_deployment_key: key,
      p_observed_at: checkedAt, p_flows: flows }).returns<HealthRow[]>()
    if (error || !Array.isArray(data)) return { available: false, flows: [], last: null }
    const overall = data.find(row => row.flow === 'overall')
    return { available: true, flows: data.map(({ flow, observed_at, ready, successful_at, failed_at }) => ({
      flow, observed_at, ready, successful_at, failed_at,
    })), last: { successful_call_at: overall?.successful_at ?? null, failed_call_at: overall?.failed_at ?? null } }
  } catch {
    return { available: false, flows: [], last: null }
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function tenantStatus(raw: Record<string, unknown>): string {
  const data = record(raw.data)
  const context = record(raw.context) ?? record(data?.context) ?? data ?? raw
  const value = context.tenant_status ?? context.tenantStatus ?? context.status
  return typeof value === 'string' && value.trim() ? value.trim() : 'unknown'
}

function safeOpsError(error: unknown) {
  return {
    code: isOpsError(error) ? error.code : 'unknown_upstream_error',
    status: isOpsError(error) ? error.status : null,
    requestId: isOpsError(error) ? error.requestId : null,
    correlationId: isOpsError(error) ? error.correlationId : null,
    retryable: isOpsError(error) ? error.retryable : false,
  }
}

export async function GET(request: Request) {
  const ctx = await getAdminContext()
  const authorized = ctx.isAdmin || ctx.permissions.includes('integrations.read') || ctx.permissions.includes('admin.access')
  if (!ctx.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!authorized) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const forceFresh = new URL(request.url).searchParams.get('force_refresh') === 'true'
  const configuration = getGridexConfigurationStatus()
  const deployment = getGridexDeploymentMetadata()
  const checkedAt = new Date().toISOString()

  try {
    const [observation, feed, diagnosticsResult] = await Promise.all([
      getVerifiedOpsIntegrationObservation(forceFresh),
      loadWebsitePublicContractFeed({
        context: 'gridex integration health',
        customerType: 'private',
        forceFresh,
      }),
      fetchOpsPublicContractDiagnostics('private')
        .then((value) => ({ ok: true as const, value }))
        .catch((error) => ({ ok: false as const, error: safeOpsError(error) })),
    ])

    const context = observation.value
    const durableSnapshotStore = await inspectWebsitePublicContractSnapshotStore(context.organization_reference)
      .catch((error) => ({
        available: false as const,
        error: error instanceof Error ? error.message : String(error),
      }))

    const priceOptionCount = feed.contracts.reduce(
      (sum, contract) => sum + (contract.price_options?.length ?? 0),
      0,
    )
    const legalRequirementCount = feed.contracts.reduce(
      (sum, contract) => sum + (contract.legal_requirements?.length ?? 0),
      0,
    )
    const diagnostics = diagnosticsResult.ok
      ? diagnosticsResult.value.items.map((item) => ({
          offer_reference: item.offer_reference,
          visible: item.visible,
          blockers: item.blockers,
        }))
      : null

    const catalogueReady = feed.contracts.length > 0 && !feed.snapshot.stale
    const checkoutReady = catalogueReady && context.capabilities.website_checkout_ready && durableSnapshotStore.available
    const ok = checkoutReady && diagnosticsResult.ok
    // A cached context cannot renew a successful integration, checkout or overall observation.
    // Still record independent failures discovered during this check.
    const cached = observation.source === 'cache'
    const checkoutDependenciesReady = catalogueReady && durableSnapshotStore.available
    const history = await recordHealth(deployment, cached ? checkedAt : observation.observedAt, {
      ...(cached ? {} : { integration: true }),
      ...(cached && checkoutDependenciesReady ? {} : { checkout: checkoutReady }),
      ...(cached && checkoutDependenciesReady && diagnosticsResult.ok ? {} : { overall: ok }),
      catalogue: catalogueReady,
      diagnostics: diagnosticsResult.ok,
    })

    return NextResponse.json({
      ok,
      checked_at: checkedAt,
      force_refresh: forceFresh,
      configuration,
      deployment: {
        commit_sha: deployment.commitSha,
        deployment_id: deployment.deploymentId,
        build_timestamp: deployment.buildTimestamp,
        local_api_contract_version: GRIDEX_WEBSITE_API_CONTRACT_VERSION,
      },
      integration: {
        tenant_verified: Boolean(context.organization_reference),
        tenant_status: tenantStatus(context.raw),
        api_client_verified: Boolean(context.api_client_reference),
        contract_version: context.contract_version || null,
        active_scopes: context.active_scopes,
        website_checkout_ready: context.capabilities.website_checkout_ready,
        missing_scopes: context.capabilities.missing_website_scopes,
      },
      api_contract: {
        expected_version: GRIDEX_WEBSITE_API_CONTRACT_VERSION,
        live_version: context.contract_version || null,
        observation_source: observation.source,
        observed_at: observation.observedAt,
        breaking: releaseManifest.specifications.website.compatibility === 'breaking',
        compatible: context.contract_version === GRIDEX_WEBSITE_API_CONTRACT_VERSION,
      },
      website_contract: releaseVerification,
      customer_portal_contract: releaseVerification,
      price_options: {
        published: priceOptionCount > 0,
        schema_valid: feed.contracts.length > 0 && feed.blockedContracts.length === 0,
      },
      customer_application: {
        required_fields_supported: true,
      },
      portal_bundle: {
        profile_field: 'profile',
        canonical_references: true,
      },
      durable_public_contract_cache: durableSnapshotStore.available
        ? {
            available: true,
            snapshot_count: durableSnapshotStore.snapshotCount,
            latest_publication_revision: durableSnapshotStore.latestPublicationRevision,
            latest_accepted_count: durableSnapshotStore.latestAcceptedCount,
            latest_updated_at: durableSnapshotStore.latestUpdatedAt,
          }
        : {
            available: false,
            error: durableSnapshotStore.error,
          },
      contracts: {
        state: feed.state,
        upstream_count: feed.snapshot.contracts.length + feed.snapshot.blocked_contracts.length,
        parsed_count: feed.snapshot.contracts.length,
        browser_ready_count: feed.contracts.length,
        blocked_count: feed.blockedContracts.length,
        blocked_contracts: feed.blockedContracts,
        price_option_count: priceOptionCount,
        legal_requirement_count: legalRequirementCount,
        etag_present: Boolean(feed.snapshot.etag),
        publication_revision: feed.snapshot.publication_revision,
        contract_version: feed.snapshot.contract_version,
        source: feed.snapshot.source,
        stale: feed.snapshot.stale,
        fetched_at: feed.snapshot.fetched_at,
      },
      diagnostics: diagnosticsResult.ok
        ? { available: true, items: diagnostics }
        : { available: false, error: diagnosticsResult.error },
      history: { available: history.available, flows: history.flows },
      last: history.last ?? { successful_call_at: null, failed_call_at: null },
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const safe = safeOpsError(error)
    const history = await recordHealth(deployment, checkedAt, { overall: false })
    console.error('[gridex integration health] failed', safe)
    return NextResponse.json(
      {
        ok: false,
        checked_at: checkedAt,
        force_refresh: forceFresh,
        configuration,
        deployment: {
          commit_sha: deployment.commitSha,
          deployment_id: deployment.deploymentId,
          build_timestamp: deployment.buildTimestamp,
          local_api_contract_version: GRIDEX_WEBSITE_API_CONTRACT_VERSION,
        },
        api_contract: {
          expected_version: GRIDEX_WEBSITE_API_CONTRACT_VERSION,
          live_version: null,
          observation_source: 'unknown',
          observed_at: null,
          breaking: releaseManifest.specifications.website.compatibility === 'breaking',
          compatible: false,
        },
        website_contract: releaseVerification,
        customer_portal_contract: releaseVerification,
        error: safe,
        history: { available: history.available, flows: history.flows },
        last: history.last ?? { successful_call_at: null, failed_call_at: null },
      },
      { status: safe.status && safe.status >= 400 && safe.status < 600 ? safe.status : 502, headers: { 'Cache-Control': 'private, no-store' } },
    )
  }
}
