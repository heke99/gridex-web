import { customerAppLinkPath, customerAppTarget, customerAppWebPath } from '@/packages/mobile-foundation/src/customerAppLink'

export async function GET(request: Request, { params }: { params: Promise<{ target: string[] }> }) {
  const [section, reference, ...extra] = (await params).target
  const url = new URL(request.url)
  const target = !extra.length && !url.search ? customerAppTarget(section, reference) : null
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }
  if (!target || url.pathname !== customerAppLinkPath(target)) return new Response('Länken kunde inte öppnas.', { status: 404, headers })
  return new Response(null, { status: 307, headers: { ...headers, Location: customerAppWebPath(target) } })
}
