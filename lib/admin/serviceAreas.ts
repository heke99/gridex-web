// Shared by the dashboard and the mobile/desktop menus. Pages also check access server-side.
const serviceAreas = [
  {
    href: '/admin/agreements',
    label: 'Gridex El',
    subtitle: 'Elavtal och signering',
    icon: 'M13 2 4 14h7l-1 8 10-12h-8l1-8Z',
  },
  {
    href: '/admin/billing',
    label: 'Laddabonnemang',
    subtitle: 'Betalningar och händelser',
    icon: 'M7 3v5m10-5v5M5 8h14v4a7 7 0 0 1-14 0V8Zm7 11v3',
  },
  {
    href: '/admin/optimering',
    label: 'Biloptimering',
    subtitle: 'Laddplanering och simulering',
    icon: 'M3 16v-5l3-7h12l3 7v5H3Zm0-6h18M6 13h2m8 0h2M5 16v3m14-3v3',
  },
  {
    href: '/admin/white-label',
    label: 'White label',
    subtitle: 'Företag och varumärken',
    icon: 'M3 21V4h12v17m0-12h6v12H3M7 8h1m3 0h1m-5 4h1m3 0h1m-5 9v-5h4v5',
  },
]

export function visibleServiceAreas(permissions: string[], roles: string[]) {
  const admin = permissions.includes('admin.access')
  const superAdmin = admin && roles.includes('super_admin')
  return serviceAreas.filter(area => area.href === '/admin/agreements'
    ? admin || permissions.includes('agreements.read') || permissions.includes('agreements.write')
    : superAdmin)
}
