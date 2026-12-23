import { verifyScheduledJobRequest } from '@/lib/integrations/auth'
import { NextResponse } from 'next/server'
import { processPortalOnboardingJobs } from '@/lib/customerPortal/onboarding'
import { processAuthProfileSyncJobs } from '@/lib/customerPortal/authProfileSync'
import { processWebsiteSubmissionReconciliationJobs } from '@/lib/website/submissionStore'
import { processWebsiteStatusWebhookJobs } from '@/lib/website/checkoutStatusReadback'
import { withAbort } from '@/lib/ops/httpSafety'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const BRANCH_BUDGET_MS = 45_000

export async function POST(request: Request) {
  if (!verifyScheduledJobRequest(request, process.env.CUSTOMER_PORTAL_ONBOARDING_CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const jobs = {
    onboarding: processPortalOnboardingJobs,
    profiles: processAuthProfileSyncJobs,
    submissions: processWebsiteSubmissionReconciliationJobs,
    applicationEvents: processWebsiteStatusWebhookJobs,
  }
  const entries = Object.entries(jobs).map(([name, processJobs]) => ({
    name, processJobs, signal: AbortSignal.timeout(BRANCH_BUDGET_MS),
  }))
  const results = await Promise.allSettled(
    entries.map(({ processJobs, signal }) => withAbort(processJobs(undefined, signal), signal)),
  )
  const outcomes = Object.fromEntries(results.map((result, index) => {
    const { name, signal } = entries[index]
    if (result.status === 'fulfilled') return [name, result.value]
    const timedOut = signal.aborted && result.reason === signal.reason
    const reason = result.reason instanceof Error ? result.reason.message : result.reason?.message
    console.error('[customer portal onboarding] cron branch failed', {
      branch: name, timedOut, reason: typeof reason === 'string' ? reason.slice(0, 300) : 'unknown',
    })
    return [name, { error: timedOut ? 'branch_timeout' : 'branch_failed' }]
  }))
  const completed = results.every(result => result.status === 'fulfilled')
  const failedJobs = results.reduce((count, result) => count + (result.status === 'fulfilled' ? result.value?.failed ?? 0 : 0), 0)
  const ok = completed && failedJobs === 0
  const runStatus = !completed ? 'failed' : ok ? 'complete' : 'partial'
  if (completed) console.info('[customer portal onboarding] processed batch', { runStatus, failedJobs })
  return NextResponse.json({ ok, run_status: runStatus, failed_jobs: failedJobs, ...outcomes }, {
    status: !completed ? 500 : ok ? 200 : 503,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export async function GET(request: Request) {
  return POST(request)
}
