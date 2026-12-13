import { customerResourceResponseForPage } from '@/lib/customerPortal/resourceRoute'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  return customerResourceResponseForPage(request, 'powers-of-attorney')
}
